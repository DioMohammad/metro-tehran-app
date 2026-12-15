import { railStationIds } from "./map-geometry.mjs";

const baseStyleUrls = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
const palettes = {
  light: { background: "#eef3f6", dot: "#fff", dotBorder: "#485a63", outline: "#fff", text: "#263d4a", halo: "#fff" },
  dark: { background: "#101b22", dot: "#182932", dotBorder: "#d0dde4", outline: "#14222b", text: "#e9f1f4", halo: "#101b22" },
};
const currentTheme = () => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const overviewOptions = { padding: 28 };
// Regional frame from the west of Saveh to the east of Varamin and north of Nazarabad.
export const regionBounds = [[50.50, 35.20], [52.00, 36.20]];
const worldSizeAtZoomZero = 512;
const lineLayout = { "line-cap": "round", "line-join": "round" };
const collection = (features = []) => ({ type: "FeatureCollection", features });
const edgeKey = (line, a, b) => `${line}:${Math.min(a, b)}:${Math.max(a, b)}`;

async function requestJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`Map request failed with status ${response.status}`);
  return response.json();
}

function softenForDark(hex) {
  const channels = hex.slice(1).match(/.{2}/g);
  return `#${channels.map(channel => {
    const value = Number.parseInt(channel, 16);
    return Math.round(value + (255 - value) * .28).toString(16).padStart(2, "0");
  }).join("")}`;
}

export function geographicNetwork(network, colors) {
  const stations = [];
  const tracks = new Map();
  const darkColors = colors.map(color => color && softenForDark(color));
  const features = network.features.map(feature => {
    const { geometry, properties } = feature;
    if (geometry.type === "Point") {
      stations[properties.station] = feature;
      return feature;
    }
    const { line, from, to } = properties;
    const track = { ...feature, properties: { ...properties, color: colors[line], darkColor: darkColors[line] } };
    tracks.set(edgeKey(line, from, to), track);
    return track;
  });

  function select(route) {
    if (!route) return { data: collection(), markers: [] };
    const stops = new Set();
    const changes = new Set();
    const segments = [];
    for (const [index, leg] of route.legs.entries()) {
      if (index) changes.add(leg.stops[0]);
      for (const stop of leg.stops) stops.add(stop);
      for (let i = 1; i < leg.stops.length; i++) {
        const ids = railStationIds(leg.line, leg.stops[i - 1], leg.stops[i]);
        for (let j = 1; j < ids.length; j++) {
          const track = tracks.get(edgeKey(leg.line, ids[j - 1], ids[j]));
          if (!track) throw new Error(`Missing geographic segment for line ${leg.line}`);
          segments.push(track);
        }
      }
    }

    const start = route.legs[0].stops[0];
    const end = route.legs.at(-1).stops.at(-1);
    const markers = [[start, "start"], [end, "end"]];
    for (const station of changes) {
      if (station !== start && station !== end) markers.push([station, "transfer"]);
    }
    const stoppingPoints = [...stops].map(station => stations[station]);
    return { data: collection([...segments, ...stoppingPoints]), markers };
  }

  return { data: collection(features), stations, select };
}

function layers(theme, active, withLabels) {
  const line = (id, source, paint, filter = ["==", ["geometry-type"], "LineString"]) =>
    ({ id, type: "line", source, filter, layout: lineLayout, paint });
  const point = (id, source, paint) =>
    ({ id, type: "circle", source, filter: ["==", ["geometry-type"], "Point"], paint });
  const approximate = ["==", ["get", "geometrySource"], "approximate"];
  const palette = palettes[theme];
  const lineColor = ["get", theme === "dark" ? "darkColor" : "color"];
  const output = [
    line("metro-network-tracks", "metro-network", {
      "line-color": lineColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 8, 2, 13, 4],
      "line-opacity": active ? .28 : .83,
    }, ["all", ["==", ["geometry-type"], "LineString"], ["!", approximate]]),
    line("metro-network-approximate", "metro-network", {
      "line-color": lineColor, "line-width": 3,
      "line-opacity": active ? .28 : .83, "line-dasharray": [2, 1.5],
    }, approximate),
    point("metro-network-stations", "metro-network", {
      "circle-radius": ["case", ["get", "interchange"], 3.5, 2.5],
      "circle-color": palette.dot, "circle-opacity": active ? .55 : 1,
      "circle-stroke-color": palette.dotBorder, "circle-stroke-width": 1,
      "circle-stroke-opacity": active ? .35 : .8,
    }),
    line("metro-route-outline", "metro-route", { "line-color": palette.outline, "line-width": 10 }),
    line("metro-route-tracks", "metro-route", {
      "line-color": lineColor, "line-width": 6,
    }, ["all", ["==", ["geometry-type"], "LineString"], ["!", approximate]]),
    line("metro-route-approximate", "metro-route", {
      "line-color": lineColor, "line-width": 6, "line-dasharray": [2, 1.5],
    }, approximate),
    point("metro-route-stops", "metro-route", {
      "circle-radius": 3.3, "circle-color": palette.dot,
      "circle-stroke-color": palette.text, "circle-stroke-width": 1.25,
    }),
  ];
  if (withLabels) {
    output.push({
      id: "metro-network-labels", type: "symbol", source: "metro-network", minzoom: 11,
      filter: ["all", ["==", ["geometry-type"], "Point"],
        ["step", ["zoom"], ["==", ["get", "interchange"], true], 13, true]],
      layout: {
        "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12,
        "text-offset": [0, 0.6], "text-anchor": "top",
        "symbol-sort-key": ["case", ["get", "interchange"], 0, 1],
      },
      paint: { "text-color": palette.text, "text-halo-color": palette.halo, "text-halo-width": 1.5 },
    });
  }
  return output;
}

const blankStyle = color => ({
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": color } }],
});

export async function setupGeographicMap({ container, state, colors, onStatus, overlay, networkData }) {
  const gl = globalThis.maplibregl;
  if (!gl) throw new Error("MapLibre did not load");
  const network = geographicNetwork(networkData ?? await requestJson("./metro-network.geojson"), colors);
  const baseStyles = new Map();
  let theme = currentTheme();
  if (gl.getRTLTextPluginStatus() === "unavailable") {
    const rtlUrl = new URL("./vendor/rtl-text/mapbox-gl-rtl-text.js", import.meta.url);
    gl.setRTLTextPlugin(rtlUrl.href, true).catch(error => console.warn(error));
  }

  const fullExtent = new gl.LngLatBounds();
  for (const station of network.stations) fullExtent.extend(station.geometry.coordinates);
  const regionExtent = new gl.LngLatBounds(regionBounds).extend(fullExtent);

  function styleFor(route, background) {
    const base = background ?? blankStyle(palettes[theme].background);
    return {
      ...base,
      sources: {
        ...base.sources,
        "metro-network": { type: "geojson", data: network.data },
        "metro-route": { type: "geojson", data: network.select(route).data },
        ...(overlay && { "journey-overlay": { type: "geojson", data: overlay.data() } }),
      },
      layers: [
        ...base.layers.filter(layer => !layer.id.startsWith("railway")),
        ...layers(theme, Boolean(route), Boolean(background?.glyphs)),
        ...(overlay ? overlay.layers(theme) : []),
      ],
    };
  }

  const map = new gl.Map({
    container, style: styleFor(state.route, null), bounds: fullExtent,
    fitBoundsOptions: overviewOptions, maxZoom: 17,
    attributionControl: false, renderWorldCopies: false,
    dragRotate: false, pitchWithRotate: false, touchPitch: false, scrollZoom: true,
  });
  map.touchZoomRotate.disableRotation();
  map.getCanvas().setAttribute("aria-label", "نقشه جغرافیایی متروی تهران و البرز");
  let overview;
  let markers = [];
  let online = false;
  let ready = false;
  let pending = true;
  let loading = true;
  let styleRevision = 0;
  let errors = 0;

  function reportStatus() {
    onStatus({ online, ready, loading });
  }

  function replaceStyle(background) {
    ready = false;
    online = Boolean(background);
    errors = 0;
    reportStatus();
    map.setStyle(styleFor(state.route, background), { diff: false });
  }

  async function loadBasemap(themeChanged = false) {
    const requestedTheme = theme;
    const revision = ++styleRevision;
    const cached = baseStyles.get(theme);
    if (cached) {
      loading = false;
      replaceStyle(cached);
      return;
    }

    loading = true;
    if (themeChanged) replaceStyle(null);
    const background = await requestJson(baseStyleUrls[requestedTheme], {
      signal: AbortSignal.timeout(4500),
    }).catch(() => null);
    if (revision !== styleRevision) return;
    loading = false;
    if (background) {
      baseStyles.set(requestedTheme, background);
      replaceStyle(background);
    } else {
      reportStatus();
    }
  }

  function redraw(fit) {
    if (!ready) return;
    const route = state.route;
    const { data, markers: routeMarkers } = network.select(route);
    map.getSource("metro-route").setData(data);
    const overlayData = overlay?.data();
    if (overlayData) map.getSource("journey-overlay").setData(overlayData);
    map.setPaintProperty("metro-network-tracks", "line-opacity", route ? .28 : .83);
    map.setPaintProperty("metro-network-approximate", "line-opacity", route ? .28 : .83);
    map.setPaintProperty("metro-network-stations", "circle-opacity", route ? .55 : 1);
    map.setPaintProperty("metro-network-stations", "circle-stroke-opacity", route ? .35 : .8);
    for (const marker of markers) marker.remove();
    markers = routeMarkers.map(([id, kind]) => {
      const station = network.stations[id];
      const element = document.createElement("div");
      element.className = `geo-marker map-${kind}`;
      const label = document.createElement("span");
      label.dir = "rtl";
      label.textContent = station.properties.name;
      element.append(label);
      return new gl.Marker({ element }).setLngLat(station.geometry.coordinates).addTo(map);
    });
    if (fit) {
      if (route || overlayData?.features.length) {
        const extent = new gl.LngLatBounds();
        for (const { geometry } of [...data.features, ...(overlayData?.features ?? [])]) {
          const coordinates = geometry.type === "Point" ? [geometry.coordinates] : geometry.coordinates;
          for (const coordinate of coordinates) extent.extend(coordinate);
        }
        map.fitBounds(extent, { padding: overlay?.padding() ?? 55, maxZoom: 14, duration: 0 });
      } else {
        reset();
      }
    }
    pending = false;
  }

  function updateCameraLimits() {
    const networkCamera = map.cameraForBounds(fullExtent, overviewOptions);
    const regionalCamera = map.cameraForBounds(regionExtent);
    if (!networkCamera || !regionalCamera) return;

    const center = gl.MercatorCoordinate.fromLngLat(regionalCamera.center);
    const worldSize = worldSizeAtZoomZero * 2 ** regionalCamera.zoom;
    const halfWidth = container.clientWidth / (2 * worldSize);
    const halfHeight = container.clientHeight / (2 * worldSize);
    const southwest = new gl.MercatorCoordinate(center.x - halfWidth, center.y + halfHeight).toLngLat();
    const northeast = new gl.MercatorCoordinate(center.x + halfWidth, center.y - halfHeight).toLngLat();
    map.setMaxBounds([southwest, northeast]);
    map.setMinZoom(regionalCamera.zoom);
    overview = networkCamera;
  }

  function reset() {
    if (overview) map.jumpTo({ ...overview, pitch: 0 });
  }

  updateCameraLimits();
  map.on("resize", updateCameraLimits);

  map.getCanvas().addEventListener("keydown", event => {
    if (event.key === "0" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      reset();
    }
  });

  map.on("error", event => {
    if (!online || !["openmaptiles", "ne2_shaded"].includes(event.sourceId)) return;
    if (++errors < 3) return;
    baseStyles.delete(theme);
    replaceStyle(null);
  });
  map.on("style.load", () => {
    ready = true;
    reportStatus();
    redraw(pending);
  });
  document.addEventListener("metro-themechange", () => {
    const next = currentTheme();
    if (next === theme) return;
    theme = next;
    loadBasemap(true);
  });
  loadBasemap();

  return {
    map,
    hasApproximateTracks: network.data.features.some(feature => feature.properties.geometrySource === "approximate"),
    render(fit = true) {
      pending = fit;
      redraw(fit);
    },
    reset,
  };
}
