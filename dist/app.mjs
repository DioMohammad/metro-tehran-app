import { daySeconds, makePlanner } from "./router.mjs";
import { setupRouteMap } from "./route-map.mjs";
import { resetRoutePicker, routeLabels } from "./route-picker.mjs";

const origin = document.querySelector("#origin");
const destination = document.querySelector("#destination");
const swapStations = document.querySelector("#swap-stations");
const submit = document.querySelector("#submit");
const results = document.querySelector("#results");
const grid = document.querySelector("#route-grid");
const resultPicker = document.querySelector("#result-route-choice");
const message = document.querySelector("#form-message");
const timeLabel = document.querySelector("#current-time");
const departureToggle = document.querySelector("#departure-toggle");
const departureFields = document.querySelector("#departure-fields");
const departureSummary = document.querySelector("#departure-summary");
const departureHourLabel = document.querySelector("#departure-hour-label");
const arriveByOption = document.querySelector("#arrive-by");
const departureDays = [...departureFields.querySelectorAll('input[name="departure-day"]')];
const departureHour = document.querySelector("#departure-hour");
const departureMinute = document.querySelector("#departure-minute");
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekdayNames = ["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"];
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tehran", weekday: "short", hour: "2-digit",
  minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const numbers = new Intl.NumberFormat("fa-IR");
const number = value => numbers.format(value);
const persianTime = new Intl.DateTimeFormat("fa-IR", {
  timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const lineColors = ["", "#bc2e3b", "#28599f", "#1985b9", "#d39100", "#308751", "#ce4b78", "#8057ad"];

function tehranNow() {
  const values = Object.fromEntries(clock.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return {
    weekday: weekdays.indexOf(values.weekday),
    seconds: Number(values.hour) * 3600 + Number(values.minute) * 60 + Number(values.second),
  };
}

function travelSettings(now = tehranNow()) {
  if (departureFields.disabled) return now;
  const day = departureDays.find(input => input.checked);
  return {
    weekday: Number(day.value),
    seconds: departureHour.valueAsNumber * 3600 + departureMinute.valueAsNumber * 60,
    dayLabel: day.labels[0].textContent.trim(),
    arriveBy: arriveByOption.checked,
  };
}

function travelTimeLabel({ seconds, dayLabel, arriveBy }) {
  const mode = arriveBy ? "رسیدن تا ساعت" : "حرکت از ساعت";
  return `${mode} ${timeText(seconds)} · ${dayLabel}`;
}

function updateTravelSummary(now) {
  const settings = travelSettings(now);
  if (!settings.dayLabel) {
    departureSummary.textContent =
      `حرکت از همین حالا · ${weekdayNames[settings.weekday]}، ${timeText(settings.seconds)} به وقت تهران`;
    return;
  }
  departureHourLabel.textContent = settings.arriveBy
    ? "ساعت رسیدن" : "ساعت حرکت";
  departureSummary.textContent = departureHour.validity.valid && departureMinute.validity.valid
    ? travelTimeLabel(settings) : "ساعت و دقیقه سفر را وارد کنید.";
}

function timeText(seconds) {
  return persianTime.format((seconds % daySeconds) * 1000);
}

function durationText(seconds) {
  const minutes = Math.ceil(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  if (!hours) return `${number(minutes)} دقیقه`;
  return remaining ? `${number(hours)} ساعت و ${number(remaining)} دقیقه` : `${number(hours)} ساعت`;
}

function element(tag, className = "", content = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function stopRow(name, seconds) {
  const row = element("div", "stop");
  const time = element("time", "", timeText(seconds));
  time.dateTime = new Date(seconds * 1000).toISOString().slice(11, 19);
  row.append(element("span", "", name), time);
  return row;
}

function compareTravelTime(route, fastest) {
  const extraMinutes = Math.ceil(route.duration / 60) - Math.ceil(fastest.duration / 60);
  return extraMinutes > 0 ? `${durationText(extraMinutes * 60)} بیشتر` : "زمان تقریبی برابر";
}

function renderCard(route, title, type, stations, { comparison, deadline } = {}) {
  const card = element("article", `route-card ${type}`);
  const top = element("div", "route-top");
  const metrics = element("div", "route-metrics");
  const changes = route.changes ? `${number(route.changes)} تعویض خط` : "بدون تعویض خط";
  const trainChanges = route.legs.length - 1;
  const arrivalLabel = `رسیدن ${route.nextDay ? "فردا " : ""}ساعت ${timeText(route.arrival)}`;
  if (deadline !== undefined) {
    const earlyMinutes = Math.floor((deadline - route.arrival) / 60);
    const early = earlyMinutes > 0 ? ` · ${number(earlyMinutes)} دقیقه زودتر` : "";
    metrics.append(
      element("span", "duration", `حرکت ساعت ${timeText(route.legs[0].departure)}`),
      element("span", "arrival", arrivalLabel + early),
    );
  } else {
    metrics.append(element("span", "duration", durationText(route.duration)),
      element("span", "arrival", arrivalLabel));
  }
  const routeDetails = [changes, `${number(route.stopCount)} توقف`];
  if (trainChanges > route.changes) routeDetails.push(`${number(trainChanges)} بار جابه‌جایی قطار`);
  top.append(element("h3", "", title), metrics, element("p", "changes", routeDetails.join(" · ")));
  if (comparison) top.append(element("p", "changes", comparison));
  const legs = element("ol", "legs");
  route.legs.forEach((leg, index) => {
    const item = element("li");
    const start = stations[leg.stops[0]];
    const end = stations[leg.stops.at(-1)];
    if (index) {
      const action = route.legs[index - 1].line === leg.line ? "تعویض قطار" : "تعویض خط";
      item.append(element("p", "transfer-point", `${action} در ${start}`));
    }
    const ride = element("div", "leg");
    ride.style.setProperty("--route-line", lineColors[leg.line]);
    const heading = element("div", "leg-title");
    heading.append(
      element("span", "line-chip", `خط ${number(leg.line)}`),
      element("span", "direction", `به سمت ${stations[leg.direction]}`),
    );
    ride.append(heading, stopRow(start, leg.departure));
    const between = leg.stops.slice(1, -1);
    if (between.length) {
      const details = element("details");
      const list = element("ul");
      for (const id of between) list.append(element("li", "", stations[id]));
      details.append(element("summary", "", `${number(between.length)} ایستگاه بین راه`), list);
      ride.append(details);
    }
    ride.append(stopRow(end, leg.arrival));
    item.append(ride);
    legs.append(item);
  });
  card.append(top, legs);
  return card;
}

function displayMessage(content = "") {
  message.textContent = content;
  message.hidden = !content;
}

function drawRailArt() {
  const canvas = document.querySelector("#rail-art");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const tracks = [
    { color: "#81d8cb", path: "M -32 199 H 146 Q 165 199 178 185 L 291 72 Q 302 61 318 61 H 477", stops: [[32,199],[89,199],[157,197],[222,141],[270,93],[334,61],[391,61],[438,61]] },
    { color: "#6b96bd", path: "M 72 -15 V 40 Q 72 57 86 72 L 183 169 Q 194 180 211 180 H 421", stops: [[72,22],[96,82],[135,121],[175,161],[224,180],[278,180],[342,180],[395,180]] },
    { color: "#e8ac73", path: "M -15 104 H 201 Q 217 104 231 91 L 348 -24", stops: [[23,104],[74,104],[121,104],[170,104],[253,69],[288,34]] },
    { color: "#c299c6", path: "M 145 280 V 160 Q 145 143 159 130 L 266 23 Q 276 13 292 13 H 419", stops: [[145,242],[145,160],[191,98],[231,58],[315,13],[365,13]] },
    { color: "#72958b", path: "M 12 250 H 260 Q 276 250 291 235 L 396 130 H 481", stops: [[47,250],[115,250],[220,250],[313,213],[360,166],[433,130]] },
  ];

  const redraw = () => {
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const scale = height / 270;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
    for (let x = 10; x < width / scale; x += 16) {
      for (let y = 8; y < 270; y += 16) {
        ctx.fillStyle = "#b5dce51c";
        ctx.fillRect(x, y, 1, 1);
      }
    }
    for (const track of tracks) {
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = track.color;
      ctx.stroke(new Path2D(track.path));
      for (const [x, y] of track.stops) {
        ctx.beginPath();
        ctx.arc(x, y, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = "#173b44";
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }
    for (const [x, y] of [[121, 104], [175, 161], [313, 213], [270, 93]]) {
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#173b44";
      ctx.fill();
      ctx.lineWidth = 2.3;
      ctx.strokeStyle = "#f3fbf9";
      ctx.stroke();
    }
    const fade = ctx.createLinearGradient(0, 0, width / scale, 0);
    fade.addColorStop(.63, "#0000");
    fade.addColorStop(1, "#000");
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, width / scale, 270);
    ctx.globalCompositeOperation = "source-over";
  };
  new ResizeObserver(redraw).observe(canvas);
}

function startClock() {
  const update = () => {
    const now = tehranNow();
    timeLabel.textContent = `${timeText(now.seconds)} به وقت تهران`;
    if (departureFields.disabled) updateTravelSummary(now);
  };
  update();
  setInterval(update, 1000 * 15);
}

function normalizeStationName(name) {
  return name.normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[أإآ]/g, "ا").replace(/[\p{M}\p{Pd}\s‌‍ـ]/gu, "");
}

function prepareStationInput(input, stations, onChange) {
  const popup = input.nextElementSibling;
  const list = popup.querySelector(".station-options");
  const empty = popup.querySelector(".station-empty");
  const normalized = stations.map(station => ({ ...station, key: normalizeStationName(station.name) }));
  let selected = null;
  let matches = [];
  let active = -1;

  function setActive(index) {
    list.children[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = list.children[active];
    if (!option) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  }

  function show(query) {
    const key = normalizeStationName(query);
    matches = normalized.filter(station => station.key.includes(key));
    setActive(-1);
    list.replaceChildren(...matches.map(({ name, id }, index) => {
      const option = element("li", "", name);
      option.id = `${input.id}-station-${id}`;
      option.dataset.index = index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      return option;
    }));
    empty.hidden = matches.length > 0;
    list.scrollTop = 0;
    popup.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function close() {
    setActive(-1);
    popup.hidden = true;
    input.setAttribute("aria-expanded", "false");
  }

  function validateSelection() {
    const invalid = input.value && !selected;
    input.setCustomValidity(invalid ? "یک ایستگاه را از فهرست انتخاب کنید." : "");
  }

  function setValue({ text, station }) {
    selected = station;
    input.value = text;
    validateSelection();
    close();
  }

  function choose(station) {
    setValue({ text: station.name, station });
    onChange();
  }

  const open = () => {
    if (popup.hidden) show(selected ? "" : input.value);
  };
  input.addEventListener("focus", open);
  input.addEventListener("click", open);
  input.addEventListener("blur", close);
  input.addEventListener("input", () => {
    selected = null;
    validateSelection();
    show(input.value);
    onChange();
  });
  // Keep the text field focused when a pointer selects a result.
  list.addEventListener("mousedown", event => event.preventDefault());
  list.addEventListener("click", event => {
    const option = event.target.closest("[role=option]");
    if (option) choose(matches[Number(option.dataset.index)]);
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && !popup.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      open();
      if (!matches.length) return;
      const next = event.key === "ArrowDown" ? active + 1 : (active < 0 ? matches.length - 1 : active - 1);
      setActive(Math.max(0, Math.min(matches.length - 1, next)));
    } else if (event.key === "Enter" && !popup.hidden && (active >= 0 || !selected)) {
      event.preventDefault();
      const station = matches[active] ?? (matches.length === 1 ? matches[0] : null);
      if (station) choose(station);
      else if (input.value) input.reportValidity();
    }
  });
  input.disabled = false;
  return {
    getId: () => selected?.id,
    getValue: () => ({ text: input.value, station: selected }),
    setValue,
  };
}

async function startPlanner() {
  try {
    const response = await fetch("./timetable.json");
    if (!response.ok) throw new Error(`Timetable request failed with status ${response.status}`);
    const data = await response.json();
    const plan = makePlanner(data);
    const sorted = data.stations.map((name, id) => ({ name, id })).sort((a, b) => a.name.localeCompare(b.name, "fa"));
    const routeMap = setupRouteMap(data.stations, lineColors);

    function clearResults() {
      results.hidden = true;
      routeMap.clear();
      displayMessage();
    }

    function onStationChange() {
      clearResults();
      swapStations.disabled = !origin.value && !destination.value;
    }

    const originInput = prepareStationInput(origin, sorted, onStationChange);
    const destinationInput = prepareStationInput(destination, sorted, onStationChange);
    swapStations.addEventListener("click", () => {
      const previousOrigin = originInput.getValue();
      originInput.setValue(destinationInput.getValue());
      destinationInput.setValue(previousOrigin);
      onStationChange();
    });
    let routeCards = {};
    let activeRouteLabels = routeLabels;

    function showSelectedRoute() {
      const selected = resultPicker.value;
      const cards = [routeCards.fastest];
      if (selected !== "fastest" && routeCards[selected]) cards.push(routeCards[selected]);
      grid.replaceChildren(...cards);
      routeMap.selectRoute(selected, activeRouteLabels);
    }

    resultPicker.addEventListener("change", showSelectedRoute);
    function updateTravelSettings() {
      updateTravelSummary();
      clearResults();
    }

    function setTravelFields(open) {
      if (open && !departureDays.some(input => input.checked)) {
        const { weekday, seconds } = tehranNow();
        const scheduleDay = weekday === 4 || weekday === 5 ? weekday : 6;
        departureDays.find(input => Number(input.value) === scheduleDay).checked = true;
        departureHour.value = Math.floor(seconds / 3600);
        departureMinute.value = Math.floor(seconds / 60) % 60;
      }
      departureFields.hidden = !open;
      departureFields.disabled = !open;
      departureToggle.setAttribute("aria-expanded", String(open));
      updateTravelSettings();
      if (open) departureFields.querySelector('input[name="travel-mode"]:checked').focus();
    }

    departureToggle.addEventListener("click", () => setTravelFields(departureFields.hidden));
    document.querySelector("#departure-reset").addEventListener("click", () => {
      document.querySelector("#depart-after").checked = true;
      for (const day of departureDays) day.checked = false;
      setTravelFields(false);
      departureToggle.focus();
    });
    departureFields.addEventListener("input", updateTravelSettings);
    for (const button of departureFields.querySelectorAll("[data-step]")) {
      button.addEventListener("click", () => {
        const input = button.parentElement.querySelector("input");
        input.stepUp(Number(button.dataset.step));
        updateTravelSettings();
      });
    }
    departureToggle.disabled = false;
    submit.disabled = false;

    document.querySelector("#journey-form").addEventListener("submit", event => {
      event.preventDefault();
      displayMessage();
      results.hidden = true;
      const from = originInput.getId();
      const to = destinationInput.getId();
      if (from === undefined || to === undefined) return;
      if (from === to) {
        displayMessage("برای مبدا و مقصد، دو ایستگاه متفاوت انتخاب کنید.");
        destination.focus();
        return;
      }
      const settings = travelSettings();
      const { weekday, seconds, dayLabel, arriveBy } = settings;
      const names = data.stations;
      const routes = plan(from, to, weekday, seconds, { allowNextDay: !dayLabel, arriveBy });
      if (!routes) {
        const noJourney = arriveBy
          ? "در برنامه انتخاب‌شده، مسیری که تا این ساعت به مقصد برسد پیدا نشد."
          : "از این ساعت به بعد در برنامه انتخاب‌شده، سفر کاملی بین این دو ایستگاه پیدا نشد.";
        displayMessage(dayLabel ? noJourney : "در جدول حرکت امروز و فردا، مسیری بین این دو ایستگاه پیدا نشد.");
        return;
      }
      const { fastest, fewest, shortest } = routes;
      const fewerChanges = fastest.changes - fewest.changes;
      const fewerStops = fastest.stopCount - shortest.stopCount;
      const fewestComparison = fewerChanges > 0
        ? `${number(fewerChanges)} تعویض خط کمتر` : "تعداد تعویض خط برابر";
      const shortestComparison = [fewerStops > 0
        ? `${number(fewerStops)} توقف کمتر` : "تعداد توقف برابر"];
      const changeDifference = shortest.changes - fastest.changes;
      if (changeDifference !== 0) {
        const direction = changeDifference > 0 ? "بیشتر" : "کمتر";
        shortestComparison.push(`${number(Math.abs(changeDifference))} تعویض خط ${direction}`);
      }
      if (!arriveBy) shortestComparison.push(compareTravelTime(shortest, fastest));
      const fewestNote = arriveBy ? fewestComparison : `${fewestComparison}، ${compareTravelTime(fewest, fastest)}`;
      const deadline = arriveBy ? seconds : undefined;
      activeRouteLabels = arriveBy ? { ...routeLabels, fastest: "دیرترین حرکت" } : routeLabels;
      routeCards = {
        fastest: renderCard(fastest, activeRouteLabels.fastest, "fastest", names, { deadline }),
        fewest: renderCard(fewest, activeRouteLabels.fewest, "fewest", names,
          { comparison: fewestNote, deadline }),
        shortest: renderCard(shortest, activeRouteLabels.shortest, "shortest", names,
          { comparison: shortestComparison.join("، "), deadline }),
      };
      resetRoutePicker(resultPicker, activeRouteLabels);
      const departureLabel = dayLabel ? travelTimeLabel(settings) : `محاسبه از ${timeText(seconds)}`;
      document.querySelector("#results-context").textContent = `${names[from]} تا ${names[to]} · ${departureLabel}`;
      document.querySelector("#next-day").hidden = !routes.fastest.nextDay;
      results.hidden = false;
      routeMap.setRoutes(routes);
      showSelectedRoute();
      document.querySelector("#results-title").focus();
    });
  } catch (error) {
    console.error(error);
    displayMessage("جدول حرکت بارگیری نشد. صفحه را دوباره بارگیری کنید.");
  }
}

drawRailArt();
startClock();
startPlanner();
