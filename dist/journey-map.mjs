import { setupGeographicMap } from "./geographic-map.mjs";
import { prepareAddressPicker } from "./journey-address.mjs";
import { planMapJourney } from "./map-journey-planner.mjs";
import { daySeconds, makePlanner } from "./router.mjs";
import { distanceMeters, walkingSpeedKmh } from "./walking-router.mjs";

const byId = id => document.getElementById(id);
const viewport = byId("journey-map");
const panel = document.querySelector(".journey-panel");
const panelToggle = byId("journey-panel-toggle");
const panelContent = byId("journey-panel-content");
const notice = byId("journey-status");
const form = byId("journey-controls");
const swapPoints = byId("swap-points");
const resetPoints = byId("reset-points");
const submit = byId("plan-journey");
const resultPanel = byId("journey-result");
const hourInput = byId("journey-hour");
const minuteInput = byId("journey-minute");
const dayInput = byId("journey-day");
const departureOptions = byId("departure-options");
const departureNow = byId("departure-now");
const position = byId("use-position");
const compactLayout = window.matchMedia("(max-width: 700px), (max-height: 500px) and (pointer: coarse)");
const pointLabels = { origin: "مبدأ", destination: "مقصد" };
const points = {};
const state = { route: null };
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const lineColors = ["", "#bc2e3b", "#28599f", "#1985b9", "#d39100", "#308751", "#ce4b78", "#8057ad"];
const number = new Intl.NumberFormat("fa-IR");
const persianClock = new Intl.DateTimeFormat("fa-IR", {
  timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const tehranClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tehran", weekday: "short", hour: "2-digit",
  minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

let geographic;
let plan;
let stations;
let accesses;
let activePoint = "origin";
let result;
let request;
let locating = false;
let locationRevision = 0;
let customDeparture = false;

function setPanelExpanded(expanded) {
  if (!expanded) {
    for (const address of Object.values(addressPickers)) address.closeSearch();
  }
  panelContent.hidden = !expanded;
  panelToggle.setAttribute("aria-expanded", String(expanded));
  panelToggle.setAttribute("aria-label", expanded ? "جمع کردن باکس مسیریابی" : "باز کردن باکس مسیریابی");
  geographic?.map.resize();
}

panelToggle.addEventListener("click", () => setPanelExpanded(panelContent.hidden));
compactLayout.addEventListener("change", ({ matches }) => {
  if (!matches && panelContent.hidden) setPanelExpanded(true);
});
panelToggle.hidden = false;

function setStatus(message, error = false) {
  notice.textContent = message;
  notice.hidden = !message;
  notice.toggleAttribute("data-error", error);
}

function updateControls() {
  const mapAvailable = Boolean(geographic);
  for (const kind of Object.keys(pointLabels)) {
    byId(`${kind}-address`).disabled = !mapAvailable;
    byId(`${kind}-field`).toggleAttribute("data-map-target", activePoint === kind);
  }
  position.disabled = !mapAvailable || locating;
  const hasPointInput = Object.keys(pointLabels).some(kind => points[kind] || addressPickers[kind].getValue().text);
  swapPoints.disabled = !mapAvailable || !hasPointInput;
  resetPoints.disabled = !mapAvailable || (!hasPointInput && !locating);
  viewport.classList.toggle("is-picking", mapAvailable && Boolean(activePoint));
  submit.disabled = !mapAvailable || !points.origin || !points.destination || Boolean(request);
  form.setAttribute("aria-busy", String(Boolean(request)));
}

function clearResult() {
  request?.abort();
  request = null;
  result = null;
  state.route = null;
  resultPanel.hidden = true;
  geographic?.render(false);
}

function inBounds(coordinate) {
  return geographic?.map.getMaxBounds().contains(coordinate) ?? false;
}

function setPoint(kind, coordinate, address) {
  if (!inBounds(coordinate)) {
    setStatus("این نقطه خارج از محدوده نقشه تهران و البرز است.", true);
    return false;
  }
  if (kind === "origin") {
    locationRevision++;
    locating = false;
  }
  points[kind] = coordinate;
  if (address) addressPickers[kind].setAddress(address);
  else addressPickers[kind].resolveAddress(coordinate);
  activePoint = ["origin", "destination"].find(key => !points[key]);
  clearResult();
  updateControls();
  setStatus(activePoint ? `${pointLabels[activePoint]} را جست‌وجو کنید یا روی نقشه انتخاب کنید.` : "");
  return true;
}

function showPoint(coordinate) {
  const { map } = geographic;
  map.resize();
  map.easeTo({
    center: coordinate, zoom: Math.max(map.getZoom(), 15), duration: 0,
    offset: [compactLayout.matches ? 0 : -panel.offsetWidth / 2, 0],
  });
}

function overlayData() {
  const features = [];
  function line(coordinates, kind) {
    if (coordinates.length > 1) features.push({
      type: "Feature", properties: { kind }, geometry: { type: "LineString", coordinates },
    });
  }
  for (const [index, walk] of (result?.walks ?? []).entries()) {
    line(walk.coordinates, index ? "egress" : "access");
    for (const connector of walk.connectors) line(connector, "connector");
  }
  if (result?.metro) {
    for (const access of [result.from, result.to]) {
      const station = stations[access.station].geometry.coordinates;
      if (distanceMeters(access.coordinate, station) > 3) line([access.coordinate, station], "connector");
    }
  }
  for (const [kind, coordinates] of Object.entries(points)) features.push({
    type: "Feature", properties: { kind }, geometry: { type: "Point", coordinates },
  });
  return { type: "FeatureCollection", features };
}

function overlayLayers(theme) {
  const dark = theme === "dark";
  const line = (id, filter, paint) => ({
    id, type: "line", source: "journey-overlay", filter, paint,
    layout: { "line-join": "round", "line-cap": "round" },
  });
  const walks = ["in", ["get", "kind"], ["literal", ["access", "egress"]]];
  const border = dark ? "#14222b" : "#fff";
  return [
    line("journey-walk-halo", walks, { "line-width": 7, "line-color": border }),
    line("journey-walk-path", walks, {
      "line-color": ["case", ["==", ["get", "kind"], "access"], dark ? "#6edbbe" : "#006a59", dark ? "#e5b0ff" : "#783bac"],
      "line-width": 4, "line-dasharray": [1.7, 1.1],
    }),
    line("journey-connectors", ["==", ["get", "kind"], "connector"], {
      "line-width": 2, "line-color": dark ? "#e2eaf0" : "#4a636c", "line-dasharray": [1, 2],
    }),
    {
      id: "journey-pins", type: "circle", source: "journey-overlay",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 8,
        "circle-color": ["case", ["==", ["get", "kind"], "origin"], dark ? "#77ceb0" : "#007654", dark ? "#ef8296" : "#ad2943"],
        "circle-stroke-width": 2, "circle-stroke-color": border,
      },
    },
  ];
}

function overlayPadding() {
  if (compactLayout.matches) {
    const vertical = Math.min(30, Math.floor(viewport.clientHeight / 5));
    return { top: vertical, right: 24, bottom: vertical, left: 24 };
  }
  return { top: 38, right: panel.offsetWidth + 36, bottom: 42, left: 36 };
}

function tehranNow() {
  const parts = Object.fromEntries(tehranClock.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return { weekday: weekdays.indexOf(parts.weekday), seconds: parts.hour * 3600 + parts.minute * 60 + Number(parts.second) };
}

function departureSettings() {
  return customDeparture
    ? { weekday: Number(dayInput.value), seconds: hourInput.valueAsNumber * 3600 + minuteInput.valueAsNumber * 60 }
    : tehranNow();
}

function setDepartureDefaults() {
  const { weekday, seconds } = tehranNow();
  dayInput.value = String(weekday < 4 ? 6 : weekday);
  hourInput.value = String(Math.floor(seconds / 3600)).padStart(2, "0");
  minuteInput.value = String(Math.floor(seconds / 60) % 60).padStart(2, "0");
}

function durationText(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remainder = seconds % 60;
  const values = [];
  if (hours) values.push(`${number.format(hours)} ساعت`);
  if (minutes) values.push(`${number.format(minutes)} دقیقه`);
  if (remainder || !values.length) values.push(`${number.format(remainder)} ثانیه`);
  return values.join(" و ");
}

function clockText(seconds) {
  const offset = Math.floor(seconds / daySeconds);
  const time = persianClock.format((seconds % daySeconds) * 1000);
  if (offset === 1) return `${time} · روز بعد`;
  if (offset > 1) return `${time} · ${number.format(offset)} روز بعد`;
  return time;
}

function renderResult() {
  const name = id => stations[id].properties.name;
  const legs = byId("journey-legs");
  legs.replaceChildren();
  function addLeg(title, subtitle) {
    const row = document.createElement("li");
    const details = document.createElement("span");
    details.textContent = subtitle;
    row.append(title, details);
    legs.append(row);
  }
  function addWalk(title, walk) {
    addLeg(title, `${number.format(Math.round(walk.distance))} متر · ${durationText(walk.seconds)}`);
  }
  const speed = `سرعت محاسباتی پیاده‌روی ${number.format(walkingSpeedKmh)} کیلومتر بر ساعت.`;
  byId("result-time").textContent = durationText(result.arrival - result.start);
  byId("result-arrival").textContent = `رسیدن ${clockText(result.arrival)}`;
  if (result.metro) {
    const { from, to, metro, walks, firstTrain, lastTrain, stationAccessSeconds } = result;
    addWalk(`پیاده تا ${name(from.station)}`, walks[0]);
    const nextDayOffset = firstTrain - metro.legs[0].departure;
    for (const leg of metro.legs) {
      const title = `خط ${number.format(leg.line)} از ${name(leg.stops[0])} تا ${name(leg.stops.at(-1))}`;
      addLeg(title, `به‌سمت ${name(leg.direction)} · حرکت ${clockText(leg.departure + nextDayOffset)} · رسیدن ${clockText(leg.arrival + nextDayOffset)}`);
    }
    addWalk(`پیاده از ${name(to.station)} تا مقصد`, walks[1]);
    byId("result-arrival").title = `رسیدن مترو به ${name(to.station)} در ${clockText(lastTrain)}`;
    const entryNote = from.isEntrance && to.isEntrance ? "" : " برای ایستگاه بدون ورودی تطبیق‌داده‌شده، نقطه ایستگاه روی نقشه استفاده شده است.";
    byId("journey-assumptions").textContent = `${speed} برای ورود تا سکو و خروج از ایستگاه، هر کدام ${durationText(stationAccessSeconds)} در نظر گرفته شده است.${entryNote}`;
    setStatus("");
  } else {
    addWalk("پیاده از مبدا تا مقصد", result.walks[0]);
    byId("result-arrival").removeAttribute("title");
    byId("journey-assumptions").textContent = speed;
    setStatus(`نزدیک‌ترین ایستگاه به هر دو نقطه «${name(result.from.station)}» است. مسیر مستقیم پیاده نمایش داده می‌شود.`);
  }
  byId("journey-details").open = !compactLayout.matches;
  resultPanel.hidden = false;
  state.route = result.metro;
  geographic.map.resize();
  geographic.render();
}

const addressPickers = {};
for (const kind of Object.keys(pointLabels)) {
  addressPickers[kind] = prepareAddressPicker(byId(`${kind}-field`), {
    inBounds,
    onFocus() {
      activePoint = kind;
      updateControls();
      setStatus(`${pointLabels[kind]} را جست‌وجو کنید یا روی نقشه انتخاب کنید.`);
    },
    onEdit() {
      activePoint = kind;
      if (kind === "origin" && locating) {
        locationRevision++;
        locating = false;
      }
      if (points[kind]) {
        delete points[kind];
        clearResult();
      }
      updateControls();
      setStatus("");
    },
    onSelect({ coordinate, address }) {
      if (setPoint(kind, coordinate, address)) showPoint(coordinate);
    },
  });
}

// Keep suggestions open until the click so the bottom panel does not move the buttons.
for (const button of [swapPoints, resetPoints]) {
  button.addEventListener("pointerdown", event => event.preventDefault());
}

resetPoints.addEventListener("click", () => {
  geographic.map.getCanvas().focus({ preventScroll: true });
  locationRevision++;
  locating = false;
  for (const [kind, picker] of Object.entries(addressPickers)) {
    delete points[kind];
    picker.setAddress("");
  }
  activePoint = "origin";
  clearResult();
  updateControls();
  setStatus("مبدأ را جست‌وجو کنید یا روی نقشه انتخاب کنید.");
});

swapPoints.addEventListener("click", () => {
  swapPoints.focus({ preventScroll: true });
  const origin = { coordinate: points.origin, ...addressPickers.origin.getValue() };
  const destination = { coordinate: points.destination, ...addressPickers.destination.getValue() };
  locationRevision++;
  locating = false;

  for (const [kind, { coordinate, text, draft }] of Object.entries({ origin: destination, destination: origin })) {
    if (coordinate) points[kind] = coordinate;
    else delete points[kind];
    if (coordinate && !text) addressPickers[kind].resolveAddress(coordinate);
    else addressPickers[kind].setAddress(text, draft);
  }
  activePoint = Object.keys(pointLabels).find(kind => !points[kind]);
  clearResult();
  updateControls();
  setStatus(activePoint
    ? `${pointLabels[activePoint]} را جست‌وجو کنید یا روی نقشه انتخاب کنید.`
    : "مبدأ و مقصد جابه‌جا شدند. مسیر را دوباره پیدا کنید.");
});

function readDevicePosition(options) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

position.addEventListener("click", async () => {
  if (panelContent.hidden) setPanelExpanded(true);
  activePoint = "origin";
  if (!globalThis.isSecureContext || !navigator.geolocation) {
    updateControls();
    setStatus("دریافت موقعیت در این مرورگر در دسترس نیست. صفحه را با HTTPS در مرورگر گوشی باز کنید یا مبدأ را روی نقشه انتخاب کنید.", true);
    return;
  }

  const revision = ++locationRevision;
  locating = true;
  updateControls();

  let approximate;
  let failure;
  for (const precise of [false, true]) {
    setStatus(precise ? "در حال تلاش دوباره برای دریافت موقعیت دقیق…" : "در حال دریافت موقعیت…");
    try {
      const { coords } = await readDevicePosition({
        enableHighAccuracy: precise,
        timeout: precise ? 18_000 : 7_000,
        maximumAge: precise ? 0 : 30_000,
      });
      if (revision !== locationRevision) return;

      const coordinate = [coords.longitude, coords.latitude];
      if (coords.accuracy <= 120) {
        locating = false;
        if (inBounds(coordinate)) {
          setPoint("origin", coordinate);
          showPoint(coordinate);
        } else {
          updateControls();
          setStatus("موقعیت شما خارج از محدودهٔ نقشهٔ تهران و البرز است. می‌توانید مبدأ را روی نقشه انتخاب کنید.", true);
        }
        return;
      }

      if (inBounds(coordinate) && coords.accuracy < (approximate?.accuracy ?? Infinity)) {
        approximate = { coordinate, accuracy: coords.accuracy };
      }
    } catch (error) {
      if (revision !== locationRevision) return;
      failure = error;
      if (error.code === 1) break;
    }
  }

  locating = false;
  updateControls();
  if (failure?.code === 1) {
    setStatus("اجازهٔ دسترسی به موقعیت داده نشده. در تنظیمات مرورگر، دسترسی موقعیت این سایت را فعال کنید.", true);
  } else if (approximate) {
    if (approximate.accuracy <= 500) showPoint(approximate.coordinate);
    setStatus("دقت موقعیت برای انتخاب مبدأ کافی نیست. موقعیت دقیق گوشی را فعال کنید یا مبدأ را روی نقشه انتخاب کنید.", true);
  } else if (failure?.code === 3) {
    setStatus("دریافت موقعیت بیش از حد طول کشید. دوباره تلاش کنید یا مبدأ را روی نقشه انتخاب کنید.", true);
  } else {
    setStatus("گوشی موقعیت قابل‌استفاده‌ای برنگرداند. روشن بودن موقعیت مکانی گوشی را بررسی کنید یا مبدأ را روی نقشه انتخاب کنید.", true);
  }
});

function timeChanged() {
  clearResult();
  updateControls();
  if (points.origin && points.destination) setStatus("زمان سفر تغییر کرد. مسیر را دوباره پیدا کنید.");
}

departureOptions.addEventListener("toggle", () => {
  if (departureOptions.open && !customDeparture) setDepartureDefaults();
});
departureOptions.addEventListener("input", () => {
  customDeparture = true;
  timeChanged();
});
for (const input of [hourInput, minuteInput]) {
  input.addEventListener("change", () => {
    if (input.validity.valid) input.value = String(input.valueAsNumber).padStart(2, "0");
  });
}
departureOptions.addEventListener("invalid", () => {
  departureOptions.open = true;
}, true);
departureNow.addEventListener("click", () => {
  customDeparture = false;
  setDepartureDefaults();
  departureOptions.open = false;
  departureOptions.querySelector("summary").focus();
  timeChanged();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (submit.disabled) return;
  if (distanceMeters(points.origin, points.destination) < 1) {
    setStatus("مبدا و مقصد باید دو نقطه متفاوت باشند.", true);
    return;
  }
  clearResult();
  const controller = new AbortController();
  request = controller;
  updateControls();
  setStatus("در حال پیدا کردن مسیر پیاده و مترو…");
  try {
    const journey = await planMapJourney({
      points: { ...points }, accesses, departure: departureSettings(), plan, signal: controller.signal,
    });
    if (request !== controller) return;
    result = journey;
    renderResult();
  } catch (error) {
    if (request === controller) setStatus(error.message, true);
  } finally {
    if (request === controller) {
      request = null;
      updateControls();
    }
  }
});

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

async function start() {
  try {
    const [network, timetable, entranceData] = await Promise.all([
      loadJson("./metro-network.geojson"),
      loadJson("./timetable.json"),
      loadJson("./metro-entrances.json").catch(() => ({})),
    ]);
    stations = [];
    for (const feature of network.features) {
      if (feature.geometry.type === "Point") stations[feature.properties.station] = feature;
    }
    accesses = stations.flatMap(({ geometry }, station) => {
      const entrances = entranceData[station];
      return entrances?.length
        ? entrances.map(coordinate => ({ station, coordinate, isEntrance: true }))
        : [{ station, coordinate: geometry.coordinates, isEntrance: false }];
    });
    plan = makePlanner(timetable);
    geographic = await setupGeographicMap({
      container: viewport, state, colors: lineColors, networkData: network,
      overlay: { data: overlayData, layers: overlayLayers, padding: overlayPadding },
      onStatus({ online, loading }) {
        byId("basemap-tiles-credit").hidden = !online;
        const status = byId("basemap-status");
        status.textContent = "نقشه خیابان‌ها در دسترس نیست. شبکه مترو نمایش داده می‌شود.";
        status.hidden = online || loading;
      },
    });
    const { map } = geographic;
    map.getCanvas().setAttribute("aria-label", "نقشه انتخاب مبدا و مقصد");
    map.on("click", ({ lngLat }) => {
      if (activePoint) setPoint(activePoint, lngLat.toArray());
    });
    setDepartureDefaults();
    for (const control of [dayInput, hourInput, minuteInput, departureNow]) control.disabled = false;
    updateControls();
    setStatus("مبدأ را جست‌وجو کنید یا روی نقشه انتخاب کنید.");
  } catch (error) {
    console.error(error);
    setStatus("آماده‌سازی نقشه ممکن نشد. صفحه را دوباره بارگیری کنید.", true);
  }
}

start();
