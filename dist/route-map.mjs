import { setupGeographicMap } from "./geographic-map.mjs";
import { routeLabels } from "./route-picker.mjs";

export function setupRouteMap(stations, colors) {
  const panel = document.querySelector("#route-map");
  const summary = panel.querySelector("#map-summary");
  const geographicViewport = panel.querySelector("#map-geographic");
  const overview = panel.querySelector("#map-overview");
  const status = panel.querySelector("#map-geographic-status");
  const attribution = panel.querySelector("#map-attribution");
  const tileAttribution = panel.querySelector("#map-tiles-attribution");
  const approximateKey = panel.querySelector("#map-approximate-key");
  const lineLegend = panel.querySelector("#map-lines");
  for (let line = 1; line < colors.length; line++) {
    const item = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.className = "map-key";
    swatch.style.backgroundColor = colors[line];
    swatch.setAttribute("aria-hidden", "true");
    item.append(swatch, `خط ${line.toLocaleString("fa-IR")}`);
    lineLegend.append(item);
  }
  const state = { route: null };
  let routes;
  let geographic;
  let geographicReady = false;

  overview.addEventListener("click", () => geographic?.reset());

  setupGeographicMap({
    container: geographicViewport, state, colors,
    onStatus({ online, ready, loading }) {
      geographicReady = ready;
      overview.disabled = !geographic || !ready;
      attribution.hidden = !ready;
      tileAttribution.hidden = !online;
      status.textContent = loading ? "در حال بارگیری نقشه زمینه…"
        : online ? "" : "نقشه زمینه در دسترس نیست. شبکه مترو نمایش داده می‌شود.";
      status.hidden = !status.textContent;
    },
  }).then(map => {
    geographic = map;
    overview.disabled = !geographicReady;
    approximateKey.hidden = !map.hasApproximateTracks;
  }).catch(error => {
    console.warn(error);
    status.textContent = "نقشه جغرافیایی در دسترس نیست.";
    status.hidden = false;
    geographicViewport.hidden = true;
  });

  function selectRoute(key, labels = routeLabels) {
    state.route = routes?.[key] ?? null;
    if (state.route) {
      const { legs } = state.route;
      const start = legs[0].stops[0];
      const end = legs.at(-1).stops.at(-1);
      summary.textContent = `${labels[key]} از ${stations[start]} تا ${stations[end]}`;
    } else {
      summary.textContent = "شبکه مترو";
    }

    geographic?.render();
  }

  return {
    setRoutes(nextRoutes) { routes = nextRoutes; },
    selectRoute,
    clear() {
      if (!state.route) return;
      routes = null;
      selectRoute();
    },
  };
}
