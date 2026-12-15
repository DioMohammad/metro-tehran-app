// Maximum distance along the pedestrian network, for each walking leg.
export const maxWalkingLegMeters = 10_000;
export const walkingSpeedKmh = 4;
export const walkingSeconds = meters => Math.ceil(meters * 3.6 / walkingSpeedKmh);

export function distanceMeters([fromLng, fromLat], [toLng, toLat]) {
  const radians = Math.PI / 180;
  const deltaLat = (toLat - fromLat) * radians;
  const deltaLng = (toLng - fromLng) * radians;
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(fromLat * radians) *
    Math.cos(toLat * radians) * Math.sin(deltaLng / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
}

let worker;
let sequence = 0;
const pending = new Map();

function walkingWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./walking-worker.mjs", import.meta.url), { type: "module" });
  worker.addEventListener("message", ({ data }) => pending.get(data.id)?.(data));
  worker.addEventListener("error", () => {
    worker.terminate();
    worker = undefined;
    for (const finish of pending.values()) finish({ error: "راه‌اندازی مسیریاب پیاده ممکن نشد." });
  });
  return worker;
}

function request(payload, signal) {
  signal?.throwIfAborted();
  const client = walkingWorker();
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    function cleanup() {
      signal?.removeEventListener("abort", cancel);
      pending.delete(id);
    }
    function cancel() {
      cleanup();
      reject(signal.reason);
    }
    pending.set(id, ({ result, error }) => {
      cleanup();
      if (error) reject(new Error(error));
      else resolve(result);
    });
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      client.postMessage({ ...payload, id, maxMeters: maxWalkingLegMeters });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function nearestAccessPair(points, accesses, { signal } = {}) {
  return request({ points, accesses }, signal);
}

export async function walkingRoute(from, to, { signal } = {}) {
  const result = await request({ points: { origin: from, destination: to } }, signal);
  return result?.walk ?? null;
}
