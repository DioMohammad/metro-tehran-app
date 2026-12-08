// Station IDs follow the order in timetable.json.
const branches = [
  [1,[0,1,2,3,4,5,6,7,8,9,10,111,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,29,30]],
  [1,[25,26,27,28]],
  [2,[31,32,33,34,35,36,37,38,39,40,41,42,43,14,44,45,46,47,48,49,50,51]],
  [3,[52,53,54,55,56,57,58,59,60,61,62,9,63,64,113,65,66,67,68,69,70,71,72,73,74]],
  [4,[75,76,77,78,79,108,41,12,80,65,81,82,48,83,84,85,86,89,91,90]],
  [4,[86,87,88]],
  [5,[51,91,92,93,94,95,96,97,98,99,100,101]],
  [6,[102,103,104,105,106,107,108,40,109,110,111,112,113,114,115,116,117,118,119,120,121,122,123,124,125,126]],
  [7,[127,128,129,130,131,132,17,67,133,134,135,136,47,82,137,116,138,139,140,141,142]],
];

const graph = new Map();
for (const [line, stations] of branches) {
  for (let i = 1; i < stations.length; i++) {
    const from = stations[i - 1];
    const to = stations[i];
    for (const [start, end] of [[from, to], [to, from]]) {
      const key = `${line}:${start}`;
      if (!graph.has(key)) graph.set(key, []);
      graph.get(key).push(end);
    }
  }
}

export function railStationIds(line, from, to) {
  const queue = [{ station: from, ids: [from] }];
  const visited = new Set([from]);
  for (const { station, ids } of queue) {
    if (station === to) return ids;
    for (const end of graph.get(`${line}:${station}`) ?? []) {
      if (visited.has(end)) continue;
      visited.add(end);
      queue.push({ station: end, ids: [...ids, end] });
    }
  }
  throw new Error(`Missing metro connection for line ${line}: ${from}–${to}`);
}
