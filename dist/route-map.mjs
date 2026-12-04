import { setupGeographicMap } from "./geographic-map.mjs";
import { branches, mapLegPoints, mapView, positions } from "./map-geometry.mjs";
import { routeLabels } from "./route-picker.mjs";

const svgNamespace = "http://www.w3.org/2000/svg";
const zoomLevels = [1, 1.5, 2, 3];

function svgElement(tag, attributes) {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

const stationLines = positions.map(() => new Set());
const terminals = new Set();
for (const [line, ids] of branches) {
  terminals.add(ids[0]);
  terminals.add(ids.at(-1));
  for (const id of ids) stationLines[id].add(line);
}

function drawNetwork(stations, colors) {
  const network = svgElement("g", { class: "map-network" });
  for (const [line, ids] of branches) {
    network.append(svgElement("polyline", {
      class: "map-network-line", stroke: colors[line],
      points: ids.map(id => positions[id].join(",")).join(" "),
    }));
  }
  positions.forEach(([x, y], id) => {
    const lines = [...stationLines[id]];
    const interchange = lines.length > 1;
    const dot = svgElement("circle", {
      class: "map-network-stop", cx: x, cy: y, r: interchange ? 8 : 5,
      stroke: interchange ? "#435d6b" : colors[lines[0]],
    });
    const title = svgElement("title", {});
    title.textContent = stations[id];
    dot.append(title);
    network.append(dot);
  });
  return network;
}

function drawLabels(layer, stations, route, zoomIndex) {
  const { legs } = route;
  const start = legs[0].stops[0];
  const end = legs.at(-1).stops.at(-1);
  const transfers = legs.slice(1).map(leg => leg.stops[0]);
  const active = new Set([start, end, ...transfers]);
  const hubs = stationLines.flatMap((lines, id) => lines.size > 1 ? [id] : []);
  const routeStops = legs.flatMap(leg => leg.stops);
  const labels = new Set([
    ...active, ...terminals, ...hubs,
    ...(zoomIndex >= 1 ? routeStops : []),
    ...(zoomIndex >= 2 ? stations.keys() : []),
  ]);
  const placed = positions.map(([x, y]) => [x - 9, y - 9, x + 9, y + 9]);
  const overlaps = ([left, top, right, bottom], [l, t, r, b]) =>
    left < r && right > l && top < b && bottom > t;

  for (const id of labels) {
    const [x, y] = positions[id];
    const isActive = active.has(id);
    const fontSize = isActive ? 21 : zoomIndex >= 2 ? 15 : 17;
    const text = svgElement("text", {
      class: isActive ? "map-label map-label-active" : "map-label",
      "font-size": fontSize, "text-anchor": "middle",
      "dominant-baseline": "central", direction: "rtl",
    });
    text.textContent = stations[id];
    layer.append(text);
    const measured = text.getComputedTextLength();
    const halfWidth = (measured || stations[id].length * fontSize * .55) / 2 + 5;
    const halfHeight = fontSize / 2 + 3;
    const gap = isActive ? 19 : 12;
    const dx = halfWidth + gap;
    const dy = halfHeight + gap;
    const offsets = [[0,-dy],[dx,0],[-dx,0],[0,dy],[dx,-dy],[-dx,-dy],[dx,dy],[-dx,dy]];
    const labelPosition = offsets.map(([ox, oy]) => [x + ox, y + oy]).find(([cx, cy]) => {
      const area = [cx - halfWidth, cy - halfHeight, cx + halfWidth, cy + halfHeight];
      return area[0] >= 12 && area[1] >= 12 && area[2] <= mapView.width - 12 &&
        area[3] <= mapView.height - 12 && !placed.some(box => overlaps(area, box));
    });
    if (!labelPosition) {
      text.remove();
      continue;
    }
    const [cx, cy] = labelPosition;
    placed.push([cx - halfWidth, cy - halfHeight, cx + halfWidth, cy + halfHeight]);
    text.setAttribute("x", cx);
    text.setAttribute("y", cy);
  }
}

function addMarker(layer, station, name, kind) {
  const [x, y] = positions[station];
  const marker = svgElement("g", { class: `map-marker map-${kind}` });
  const title = svgElement("title", {});
  title.textContent = name;
  marker.append(title);
  if (kind === "transfer") {
    marker.append(svgElement("rect", {
      x: x - 11, y: y - 11, width: 22, height: 22, rx: 4,
      transform: `rotate(45 ${x} ${y})`,
    }));
  } else {
    marker.append(svgElement("circle", { cx: x, cy: y, r: 13 }));
  }
  layer.append(marker);
}

function setupSchematic(panel, stations, colors, zoom) {
  const viewport = panel.querySelector("#map-viewport");
  const sheet = panel.querySelector("#map-sheet");
  const svg = panel.querySelector("#map-overlay");
  const routeLayer = svgElement("g", {});
  const labelLayer = svgElement("g", {});
  svg.append(drawNetwork(stations, colors), routeLayer, labelLayer);
  let selectedRoute;
  let center = [mapView.width / 2, mapView.height / 2];
  let zoomIndex = 0;

  function moveToRoute() {
    viewport.scrollLeft = center[0] / mapView.width * sheet.offsetWidth - viewport.clientWidth / 2;
    viewport.scrollTop = center[1] / mapView.height * sheet.offsetHeight - viewport.clientHeight / 2;
  }

  function setZoom(index) {
    zoomIndex = index;
    viewport.classList.toggle("map-zoomed", index > 0);
    sheet.style.width = `${zoomLevels[index] * 100}%`;
    zoom.in.disabled = index === zoomLevels.length - 1;
    zoom.out.disabled = index === 0;
    zoom.reset.disabled = index === 0;
    updateLabels();
    moveToRoute();
  }

  function updateLabels() {
    labelLayer.replaceChildren();
    if (selectedRoute) drawLabels(labelLayer, stations, selectedRoute, zoomIndex);
  }

  function render(route) {
    selectedRoute = route;
    if (!route) {
      routeLayer.replaceChildren();
      center = [mapView.width / 2, mapView.height / 2];
      setZoom(0);
      return;
    }
    const { legs } = route;
    const start = legs[0].stops[0];
    const end = legs.at(-1).stops.at(-1);
    const segments = legs.map(mapLegPoints);
    const allPoints = segments.flat();
    const xs = allPoints.map(point => point[0]);
    const ys = allPoints.map(point => point[1]);
    center = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];

    const geometry = segments.map(points => points.map(pair => pair.join(",")).join(" "));
    const tracks = svgElement("g", {});
    for (const points of geometry) {
      tracks.append(svgElement("polyline", { class: "map-track-border", points }));
    }
    legs.forEach((leg, index) => {
      tracks.append(svgElement("polyline", {
        class: "map-track-color", points: geometry[index], stroke: colors[leg.line],
      }));
    });

    const markers = svgElement("g", {});
    for (const id of new Set(legs.flatMap(leg => leg.stops.slice(1, -1)))) {
      const [x, y] = positions[id];
      markers.append(svgElement("circle", { class: "map-stop", cx: x, cy: y, r: 6 }));
    }
    for (const leg of legs.slice(1)) addMarker(markers, leg.stops[0], stations[leg.stops[0]], "transfer");
    addMarker(markers, start, stations[start], "start");
    addMarker(markers, end, stations[end], "end");
    routeLayer.replaceChildren(tracks, markers);
    updateLabels();

    moveToRoute();
  }

  return {
    render,
    show: () => setZoom(zoomIndex),
    zoomIn: () => setZoom(Math.min(zoomIndex + 1, zoomLevels.length - 1)),
    zoomOut: () => setZoom(Math.max(zoomIndex - 1, 0)),
    reset: () => setZoom(0),
  };
}

export function setupRouteMap(stations, colors) {
  const panel = document.querySelector("#route-map");
  const viewport = panel.querySelector("#map-viewport");
  const summary = panel.querySelector("#map-summary");
  const geographicViewport = panel.querySelector("#map-geographic");
  const geographicButton = panel.querySelector("#map-geographic-choice");
  const schematicButton = panel.querySelector("#map-schematic-choice");
  const status = panel.querySelector("#map-geographic-status");
  const basemapCredit = panel.querySelector("#map-basemap-credit");
  const osmCredit = panel.querySelector("#map-osm-credit");
  const approximateKey = panel.querySelector("#map-approximate-key");
  const zoom = {
    in: panel.querySelector("#map-zoom-in"),
    out: panel.querySelector("#map-zoom-out"),
    reset: panel.querySelector("#map-zoom-reset"),
  };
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
  const schematic = setupSchematic(panel, stations, colors, zoom);
  const state = { route: null };
  let routes;
  let geographic;
  let geographicSelected = true;
  let geographicReady = false;
  let mapMessage = status.textContent;
  let mapFailed = false;

  function selectedMap() {
    return geographicSelected ? geographic : schematic;
  }

  function showStatus() {
    status.textContent = mapMessage;
    status.hidden = !mapMessage || (!geographicSelected && !mapFailed);
  }

  function showMap(useGeographic) {
    geographicSelected = useGeographic;
    geographicViewport.hidden = !useGeographic;
    viewport.hidden = useGeographic;
    approximateKey.hidden = !useGeographic;
    geographicButton.setAttribute("aria-pressed", String(useGeographic));
    schematicButton.setAttribute("aria-pressed", String(!useGeographic));
    if (useGeographic) {
      for (const button of Object.values(zoom)) button.disabled = !geographicReady;
    } else {
      schematic.render(state.route);
    }
    selectedMap()?.show();
    showStatus();
  }

  geographicButton.addEventListener("click", () => showMap(true));
  schematicButton.addEventListener("click", () => showMap(false));
  zoom.in.addEventListener("click", () => selectedMap()?.zoomIn());
  zoom.out.addEventListener("click", () => selectedMap()?.zoomOut());
  zoom.reset.addEventListener("click", () => selectedMap()?.reset());
  schematicButton.disabled = false;
  showMap(true);

  setupGeographicMap({
    container: geographicViewport, state, colors,
    onStatus({ online, ready, loading }) {
      geographicReady = ready;
      if (geographicSelected) {
        for (const button of Object.values(zoom)) button.disabled = !ready;
      }
      basemapCredit.hidden = !online;
      osmCredit.hidden = false;
      mapMessage = loading ? "در حال بارگیری نقشهٔ زمینه…"
        : online ? "" : "نقشهٔ زمینه در دسترس نیست. شبکهٔ مترو نمایش داده می‌شود.";
      showStatus();
    },
  }).then(map => {
    geographic = map;
    geographicButton.disabled = false;
    if (geographicSelected) map.show();
  }).catch(error => {
    console.warn(error);
    mapFailed = true;
    mapMessage = "نمای جغرافیایی در دسترس نیست. نمای شماتیک نمایش داده می‌شود.";
    showMap(false);
  });

  function selectRoute(key, labels = routeLabels) {
    state.route = routes?.[key] ?? null;
    if (state.route) {
      const { legs } = state.route;
      const start = legs[0].stops[0];
      const end = legs.at(-1).stops.at(-1);
      summary.textContent = `${labels[key]} از ${stations[start]} تا ${stations[end]}`;
    } else {
      summary.textContent = "شبکهٔ مترو";
    }

    geographic?.render();
    if (!geographicSelected) schematic.render(state.route);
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
