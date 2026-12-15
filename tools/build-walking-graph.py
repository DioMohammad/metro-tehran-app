"""Build the browser's pedestrian graph from a Geofabrik OSM PBF (requires osmium)."""

import argparse
import gzip
import math
from pathlib import Path
import struct

import osmium

# Current map region with room for pedestrian detours near its edges.
DEFAULT_BOUNDS = (50.07, 34.78, 52.08, 36.24)
SCALE = 10_000_000
WALKABLE = frozenset("""
    footway path pedestrian living_street service residential unclassified
    track steps corridor road tertiary tertiary_link secondary secondary_link
    primary primary_link
""".split())
MOTORIZED = frozenset(("trunk", "trunk_link", "motorway", "motorway_link"))
ALLOWED = frozenset(("yes", "designated", "permissive"))
RESTRICTED = frozenset(("no", "private", "customers", "permit", "use_sidepath"))


def blocks_walking(tags):
    foot = tags.get("foot")
    return foot in RESTRICTED or (foot not in ALLOWED and tags.get("access") in RESTRICTED)


class Extract(osmium.SimpleHandler):
    def __init__(self, bounds):
        super().__init__()
        self.bounds = bounds
        self.nodes = {}
        self.edges = {}

    def node(self, node):
        loc = node.location
        west, south, east, north = self.bounds
        if not (loc.valid() and west <= loc.lon <= east and south <= loc.lat <= north):
            return
        tags = node.tags
        if tags.get("barrier") in ("wall", "fence", "yes") or blocks_walking(tags):
            return
        self.nodes[node.id] = (loc.x, loc.y)

    def way(self, way):
        tags = way.tags
        highway = tags.get("highway")
        if highway not in WALKABLE and not (highway in MOTORIZED and tags.get("foot") in ALLOWED):
            return
        if tags.get("area") == "yes" or blocks_walking(tags):
            return
        direction = {"yes": 1, "1": 1, "-1": 2}.get(tags.get("oneway:foot"), 3)
        previous = None
        for node in way.nodes:
            current = node.ref
            if previous in self.nodes and current in self.nodes and previous != current:
                a, b = sorted((previous, current))
                flags = direction if previous == a else ((direction & 1) << 1) | (direction >> 1)
                self.edges[a, b] = self.edges.get((a, b), 0) | flags
            previous = current


def write_graph(output, coordinates, segments):
    """TMG2: spatially ordered vertices, delta-coded coordinates and edge IDs."""
    def spatial_order(node):
        x, y = coordinates[node]
        return x // 10_000, y // 10_000, x, y

    vertices = sorted(coordinates, key=spatial_order)
    ids = {node: i for i, node in enumerate(vertices)}
    edges = []
    for a, b, weight, flags in segments:
        a, b = ids[a], ids[b]
        if a > b:
            a, b = b, a
            flags = ((flags & 1) << 1) | (flags >> 1)
        edges.append((a, b, weight, flags))
    edges.sort()
    encoded = bytearray(struct.pack("<4sII", b"TMG2", len(vertices), len(edges)))

    def unsigned(value):
        while value >= 128:
            encoded.append(128 | (value & 127))
            value >>= 7
        encoded.append(value)

    def signed(value):
        unsigned(2 * value if value >= 0 else -2 * value - 1)

    x = y = 0
    for node in vertices:
        next_x, next_y = coordinates[node]
        signed(next_x - x)
        signed(next_y - y)
        x, y = next_x, next_y
    previous = 0
    for a, b, weight, flags in edges:
        unsigned(a - previous)
        unsigned(b - a)
        unsigned(weight * 4 + flags)
        previous = a

    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("wb") as target, gzip.GzipFile(filename="", mode="wb", fileobj=target, mtime=0) as stream:
        stream.write(encoded)
    print(f"{len(vertices):,} vertices, {len(edges):,} segments, {output.stat().st_size:,} bytes")


def build(pbf, output, bounds):
    if not (bounds[0] < bounds[2] and bounds[1] < bounds[3]):
        raise ValueError("Bounds must be ordered west, south, east, north.")
    graph = Extract(bounds)
    graph.apply_file(str(pbf))
    used = {node for edge in graph.edges for node in edge}
    if not used:
        raise ValueError("No pedestrian edges intersect the requested bounds.")
    scale_cm = math.pi * 637100000 / (180 * SCALE)

    def segments():
        for (a, b), flags in graph.edges.items():
            ax, ay = graph.nodes[a]
            bx, by = graph.nodes[b]
            mean_lat = math.radians((ay + by) / (2 * SCALE))
            weight = max(1, round(math.hypot((ax - bx) * math.cos(mean_lat), ay - by) * scale_cm))
            yield a, b, weight, flags

    write_graph(output, {node: graph.nodes[node] for node in used}, segments())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--bounds", nargs=4, type=float, default=DEFAULT_BOUNDS,
                        metavar=("WEST", "SOUTH", "EAST", "NORTH"))
    args = parser.parse_args()
    build(args.pbf, args.output, args.bounds)
