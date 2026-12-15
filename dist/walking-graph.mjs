import { distanceMeters, walkingSeconds } from "./walking-router.mjs";

const scale = 10_000_000;
const cellSize = 20_000;
const snapLimitMeters = 140;

class MinQueue {
  items = [];

  push(node, meters) {
    const { items } = this;
    let i = items.length;
    items.push(null);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent][1] <= meters) break;
      items[i] = items[parent];
      i = parent;
    }
    items[i] = [node, meters];
  }

  pop() {
    const { items } = this;
    const first = items[0];
    const last = items.pop();
    if (!items.length) return first;
    let i = 0;
    while (i * 2 + 1 < items.length) {
      let child = i * 2 + 1;
      if (child + 1 < items.length && items[child + 1][1] < items[child][1]) child++;
      if (items[child][1] >= last[1]) break;
      items[i] = items[child];
      i = child;
    }
    items[i] = last;
    return first;
  }
}

function key(x, y) { return x * 100_000 + y; }

function unpack(binary) {
  const header = new DataView(binary);
  if (header.byteLength < 12 || header.getUint32(0, false) !== 0x544d4732) {
    throw new Error("Unrecognized walking graph format.");
  }
  const count = header.getUint32(4, true);
  const edgeCount = header.getUint32(8, true);
  const bytes = new Uint8Array(binary, 12);
  if (count * 2 + edgeCount * 3 > bytes.length) throw new Error("Incomplete walking graph.");
  let position = 0;
  function unsigned() {
    let value = 0;
    for (let shift = 0; shift <= 28 && position < bytes.length; shift += 7) {
      const byte = bytes[position++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new Error("Invalid value in walking graph.");
  }
  function signed() {
    const value = unsigned();
    return value % 2 ? -(value + 1) / 2 : value / 2;
  }
  const vertices = new Int32Array(2 * count);
  let x = 0;
  let y = 0;
  for (let i = 0; i < vertices.length; i += 2) {
    x += signed();
    y += signed();
    vertices[i] = x;
    vertices[i + 1] = y;
  }
  const edges = new Uint32Array(4 * edgeCount);
  let a = 0;
  for (let i = 0; i < edges.length; i += 4) {
    a += unsigned();
    const b = a + unsigned();
    const weightAndFlags = unsigned();
    if (a >= b || b >= count || weightAndFlags < 5 || !(weightAndFlags & 3)) {
      throw new Error("Invalid edge in walking graph.");
    }
    edges[i] = a;
    edges[i + 1] = b;
    edges[i + 2] = Math.floor(weightAndFlags / 4);
    edges[i + 3] = weightAndFlags & 3;
  }
  if (position !== bytes.length) throw new Error("Unexpected data in walking graph.");
  return { vertices, edges };
}

export class WalkingGraph {
  constructor(binary) {
    const { vertices, edges } = unpack(binary);
    const count = vertices.length / 2;
    this.vertices = vertices;
    this.edges = edges;
    this.offsets = new Uint32Array(count + 1);
    this.incident = new Uint32Array(edges.length / 2);
    this.cells = new Map();

    const { offsets, cells } = this;
    for (let edge = 0; edge < edges.length; edge += 4) {
      const a = edges[edge];
      const b = edges[edge + 1];
      offsets[a + 1]++;
      offsets[b + 1]++;
      const ax = Math.floor(vertices[2 * a] / cellSize);
      const ay = Math.floor(vertices[2 * a + 1] / cellSize);
      const bx = Math.floor(vertices[2 * b] / cellSize);
      const by = Math.floor(vertices[2 * b + 1] / cellSize);
      for (let x = Math.min(ax, bx); x <= Math.max(ax, bx); x++) {
        for (let y = Math.min(ay, by); y <= Math.max(ay, by); y++) {
          const id = key(x, y);
          if (!cells.has(id)) cells.set(id, []);
          cells.get(id).push(edge);
        }
      }
    }
    for (let i = 1; i < offsets.length; i++) offsets[i] += offsets[i - 1];
    const cursor = offsets.slice(0, count);
    for (let edge = 0; edge < edges.length; edge += 4) {
      this.incident[cursor[edges[edge]]++] = edge;
      this.incident[cursor[edges[edge + 1]]++] = edge;
    }
  }

  coordinate(node) {
    return [this.vertices[2 * node] / scale, this.vertices[2 * node + 1] / scale];
  }

  snap(point) {
    const [lon, lat] = point;
    const x = Math.floor(lon * scale / cellSize);
    const y = Math.floor(lat * scale / cellSize);
    const longitudeScale = Math.cos(lat * Math.PI / 180);
    let best;
    const visited = new Set();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const edge of this.cells.get(key(x + dx, y + dy)) ?? []) {
          if (visited.has(edge)) continue;
          visited.add(edge);
          const [aLon, aLat] = this.coordinate(this.edges[edge]);
          const [bLon, bLat] = this.coordinate(this.edges[edge + 1]);
          const vx = (bLon - aLon) * longitudeScale;
          const vy = bLat - aLat;
          const length2 = vx * vx + vy * vy;
          const t = length2 === 0 ? 0 : Math.max(0, Math.min(1,
            ((lon - aLon) * longitudeScale * vx + (lat - aLat) * vy) / length2));
          const coordinate = [aLon + (bLon - aLon) * t, aLat + vy * t];
          const meters = distanceMeters(point, coordinate);
          if (meters <= snapLimitMeters && meters < (best?.meters ?? Infinity)) {
            best = { edge, t, coordinate, meters };
          }
        }
      }
    }
    return best;
  }

  // Positions lie on edges. Each endpoint with a permitted partial traversal
  // is a search seed (starting) or a candidate arrival (ending).
  endpointCosts({ edge, t, meters }, reverse, ending) {
    const { edges } = this;
    const cost = edges[edge + 2] / 100;
    const flags = edges[edge + 3];
    const left = cost * t;
    const right = cost * (1 - t);
    const towardEnd = reverse !== ending ? 2 : 1;
    const towardStart = 3 ^ towardEnd;
    return [
      [edges[edge], left === 0 || flags & towardStart ? left + meters : Infinity],
      [edges[edge + 1], right === 0 || flags & towardEnd ? right + meters : Infinity],
    ];
  }

  nearest(point, targets, maxMeters, reverse = false) {
    const source = this.snap(point);
    if (!source) return null;
    const arrivals = targets
      .filter(target => distanceMeters(point, target.coordinate) <= maxMeters + 2)
      .map(target => ({ target, snap: this.snap(target.coordinate) }))
      .filter(entry => entry.snap);
    if (!arrivals.length) return null;

    const { edges, vertices, offsets, incident } = this;
    const costs = new Float64Array(vertices.length / 2).fill(Infinity);
    const parents = new Int32Array(costs.length).fill(-1);
    const queue = new MinQueue();
    for (const [node, cost] of this.endpointCosts(source, reverse, false)) {
      if (cost <= maxMeters) {
        costs[node] = cost;
        queue.push(node, cost);
      }
    }

    while (queue.items.length) {
      const [node, meters] = queue.pop();
      if (meters !== costs[node]) continue;
      for (let i = offsets[node]; i < offsets[node + 1]; i++) {
        const edge = incident[i];
        const fromA = node === edges[edge];
        const direction = fromA !== reverse ? 1 : 2;
        if (!(edges[edge + 3] & direction)) continue;
        const to = edges[edge + Number(fromA)];
        const next = meters + edges[edge + 2] / 100;
        if (next > maxMeters || next >= costs[to]) continue;
        costs[to] = next;
        parents[to] = node;
        queue.push(to, next);
      }
    }

    let best = null;
    for (const { target, snap } of arrivals) {
      if (source.edge === snap.edge) {
        const direction = (snap.t > source.t) !== reverse ? 1 : 2;
        if (snap.t === source.t || edges[snap.edge + 3] & direction) {
          const distance = source.meters + snap.meters +
            Math.abs(source.t - snap.t) * edges[snap.edge + 2] / 100;
          if (distance <= maxMeters && distance < (best?.distance ?? Infinity)) {
            best = { target, snap, distance, end: -1 };
          }
        }
      }
      for (const [node, cost] of this.endpointCosts(snap, reverse, true)) {
        const distance = costs[node] + cost;
        if (distance <= maxMeters && distance < (best?.distance ?? Infinity)) {
          best = { target, snap, distance, end: node };
        }
      }
    }
    if (!best) return null;

    const coordinates = [];
    for (let node = best.end; node !== -1; node = parents[node]) coordinates.push(this.coordinate(node));
    coordinates.push(source.coordinate);
    coordinates.reverse();
    coordinates.push(best.snap.coordinate);
    if (reverse) coordinates.reverse();

    const connectors = [];
    if (source.meters > 2) connectors.push([point, source.coordinate]);
    if (best.snap.meters > 2) connectors.push([best.snap.coordinate, best.target.coordinate]);
    return {
      ...best.target,
      walk: { distance: best.distance, seconds: walkingSeconds(best.distance), coordinates, connectors },
    };
  }
}
