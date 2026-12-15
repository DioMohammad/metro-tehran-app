import { WalkingGraph } from "./walking-graph.mjs";

let loading;

async function loadGraph() {
  const response = await fetch(new URL("./walking-network.bin", import.meta.url));
  if (!response.ok || !response.body) throw new Error("Walking graph download failed.");
  const bytes = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  return new WalkingGraph(bytes);
}

self.addEventListener("message", async ({ data: { id, points, accesses, maxMeters } }) => {
  loading ??= loadGraph().catch(error => {
    loading = undefined;
    throw error;
  });
  try {
    const graph = await loading;
    const result = accesses ? {
      from: graph.nearest(points.origin, accesses, maxMeters),
      to: graph.nearest(points.destination, accesses, maxMeters, true),
    } : graph.nearest(points.origin, [{ coordinate: points.destination }], maxMeters);
    self.postMessage({ id, result });
  } catch (error) {
    console.error(error);
    self.postMessage({ id, error: "آماده‌سازی شبکهٔ پیاده ممکن نشد. صفحه را دوباره بارگیری کنید." });
  }
});
