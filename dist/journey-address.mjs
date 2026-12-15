import { regionBounds } from "./geographic-map.mjs";

const endpoint = "https://photon.komoot.io";
const bbox = regionBounds.flat().join(",");
const fallbackAddress = "نقطهٔ انتخاب‌شده روی نقشه";

function placeFromFeature({ geometry, properties = {} }) {
  if (geometry?.type !== "Point" || geometry.coordinates?.length !== 2 ||
      !geometry.coordinates.every(Number.isFinite)) return null;

  const street = [properties.street, properties.housenumber].filter(Boolean).join("، ");
  const parts = [...new Set([properties.name, street, properties.locality,
    properties.district, properties.city || properties.county || properties.state].filter(Boolean))];
  const [name, ...details] = parts;
  return name ? { name, detail: details.join("، "), address: parts.join("، "), coordinate: geometry.coordinates } : null;
}

async function lookup(path, parameters, signal) {
  const url = new URL(path, endpoint);
  url.search = new URLSearchParams(parameters);
  const response = await fetch(url, {
    headers: { "Accept-Language": "fa" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (!response.ok) throw new Error(`Photon: ${response.status}`);
  const { features } = await response.json();
  return features.map(placeFromFeature).filter(Boolean);
}

function normalizedQuery(value) {
  return value.trim().replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[\u200c\s]+/g, " ");
}

export function prepareAddressPicker(field, { onFocus, onEdit, onSelect, inBounds }) {
  const input = field.querySelector("input");
  const placeholder = input.placeholder;
  const list = field.querySelector('[role="listbox"]');
  const status = field.querySelector('[role="status"]');
  let matches = [];
  let active = -1;
  let timer;
  let searchRequest;
  let reverseRequest;
  let draft = false;

  function closeSearch() {
    clearTimeout(timer);
    searchRequest?.abort();
    matches = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    status.textContent = "";
  }

  function showResults(places) {
    matches = places;
    for (const [index, place] of places.entries()) {
      const row = document.createElement("li");
      row.id = `${list.id}-${index}`;
      row.dataset.index = String(index);
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", "false");
      const name = document.createElement("strong");
      name.textContent = place.name;
      row.append(name);
      if (place.detail) {
        const detail = document.createElement("small");
        detail.textContent = place.detail;
        row.append(detail);
      }
      list.append(row);
    }
    list.hidden = !places.length;
    input.setAttribute("aria-expanded", String(!list.hidden));
    status.textContent = places.length ? "" : "در محدودهٔ نقشه نتیجه‌ای پیدا نشد.";
  }

  function scheduleSearch() {
    closeSearch();
    const q = normalizedQuery(input.value);
    if (!draft || q.length < 3) return;
    timer = setTimeout(async () => {
      const controller = new AbortController();
      searchRequest = controller;
      status.textContent = "در حال جست‌وجو…";
      try {
        const places = await lookup("/api", { q, bbox, limit: 6 }, controller.signal);
        if (!controller.signal.aborted) showResults(places.filter(place => inBounds(place.coordinate)));
      } catch {
        if (!controller.signal.aborted) status.textContent = "جست‌وجو در دسترس نیست. از روی نقشه انتخاب کنید.";
      }
    }, 350);
  }

  function setAddress(address, isDraft = false) {
    reverseRequest?.abort();
    closeSearch();
    draft = isDraft;
    input.placeholder = placeholder;
    input.value = address;
  }

  async function resolveAddress([lon, lat]) {
    setAddress("");
    input.blur();
    input.placeholder = "در حال یافتن آدرس…";
    const controller = new AbortController();
    reverseRequest = controller;
    let place;
    try {
      [place] = await lookup("/reverse", { lon: lon.toFixed(5), lat: lat.toFixed(5), radius: 0.3, limit: 1 }, controller.signal);
    } catch {
      // The selected map point remains available for routing when lookup fails.
    }
    if (!controller.signal.aborted) setAddress(place?.address ?? fallbackAddress);
  }

  function choose(place) {
    if (!place) return;
    closeSearch();
    onSelect(place);
    input.blur();
  }

  input.addEventListener("focus", () => {
    onFocus();
    scheduleSearch();
  });
  input.addEventListener("blur", closeSearch);
  input.addEventListener("input", event => {
    reverseRequest?.abort();
    draft = true;
    input.placeholder = placeholder;
    onEdit();
    if (event.isComposing) closeSearch();
    else scheduleSearch();
  });
  input.addEventListener("compositionend", scheduleSearch);
  list.addEventListener("mousedown", event => event.preventDefault());
  list.addEventListener("click", event => {
    const option = event.target.closest('[role="option"]');
    if (option) choose(matches[Number(option.dataset.index)]);
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeSearch();
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(matches[Math.max(0, active)]);
    } else if (matches.length && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      list.children[active]?.setAttribute("aria-selected", "false");
      const next = event.key === "ArrowDown" ? active + 1 : active < 0 ? matches.length - 1 : active - 1;
      active = Math.max(0, Math.min(matches.length - 1, next));
      const option = list.children[active];
      option.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    }
  });

  return { getValue: () => ({ text: input.value, draft }), setAddress, resolveAddress, closeSearch };
}
