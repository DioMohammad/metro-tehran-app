export const transferSeconds = 5 * 60;
export const daySeconds = 24 * 60 * 60;

function servesDay(dayType, weekday) {
  switch (dayType) {
    case 0: return weekday < 4 || weekday === 6;
    case 1: return weekday === 4;
    case 2:
    case 5: return weekday === 5;
    case 3: return true;
    case 4: return weekday !== 5;
    default: return false;
  }
}

function lowerBound(entries, seconds) {
  let left = 0;
  let right = entries.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (entries[middle].departure < seconds) left = middle + 1;
    else right = middle;
  }
  return left;
}

function reverseTrip(trip) {
  const reversed = [];
  for (let stop = trip.length - 2; stop >= 0; stop -= 2) {
    reversed.push(trip[stop], daySeconds - trip[stop + 1]);
  }
  return reversed;
}

export function makePlanner(data) {
  const size = data.stations.length;
  const cache = new Map();

  function indexDay(weekday, backwards) {
    const key = backwards ? weekday + 7 : weekday;
    if (cache.has(key)) return cache.get(key);
    const index = Array.from({ length: size }, () => []);
    for (const { day, line, trips } of data.tables) {
      if (!servesDay(day, weekday)) continue;
      for (const scheduledTrip of trips) {
        const trip = backwards ? reverseTrip(scheduledTrip) : scheduledTrip;
        for (let stop = 0; stop < trip.length - 2; stop += 2) {
          index[trip[stop]].push({ departure: trip[stop + 1], trip, stop, line });
        }
      }
    }
    for (const entries of index) entries.sort((a, b) => a.departure - b.departure);
    cache.set(key, index);
    return index;
  }

  function onward(index, station, ready, byStops) {
    // When minimizing stops, keep an express with fewer stops even if a local
    // service on the same line can arrive earlier.
    const options = new Map();
    const entries = index[station];
    for (let i = lowerBound(entries, ready); i < entries.length; i++) {
      const entry = entries[i];
      for (let end = entry.stop + 2; end < entry.trip.length; end += 2) {
        const to = entry.trip[end];
        const arrival = entry.trip[end + 1];
        const stopCount = (end - entry.stop) / 2;
        const connection = entry.line * size + to;
        const key = byStops ? `${connection}:${stopCount}` : connection;
        if (arrival < (options.get(key)?.arrival ?? Infinity)) {
          options.set(key, { ...entry, end, to, arrival, stopCount });
        }
      }
    }
    return options.values();
  }

  function search(from, to, weekday, ready, backwards, byStops = false) {
    const index = indexDay(weekday, backwards);
    const labels = new Map();
    const queue = [{ station: from, line: 0, arrival: ready, changes: 0, rides: 0, stopCount: 0, previous: null }];
    const finished = [];
    const dominates = (a, b) =>
      a.arrival <= b.arrival && a.changes <= b.changes && a.rides <= b.rides &&
      (!byStops || a.stopCount <= b.stopCount);

    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      if (current.removed || finished.some(label => dominates(label, current))) continue;
      if (current.station === to) {
        finished.push(current);
        continue;
      }
      const boardAt = current.arrival + (current.rides ? transferSeconds : 0);
      for (const leg of onward(index, current.station, boardAt, byStops)) {
        const next = {
          station: leg.to,
          line: leg.line,
          arrival: leg.arrival,
          changes: current.changes + Number(current.rides > 0 && current.line !== leg.line),
          rides: current.rides + 1,
          stopCount: current.stopCount + leg.stopCount,
          leg,
          previous: current,
        };
        if (finished.some(label => dominates(label, next))) continue;
        const key = next.line * size + next.station;
        const existing = labels.get(key) ?? [];
        if (existing.some(label => dominates(label, next))) continue;
        const retained = existing.filter(label => {
          if (!dominates(next, label)) return true;
          label.removed = true;
          return false;
        });
        retained.push(next);
        labels.set(key, retained);
        queue.push(next);
      }
    }
    if (!finished.length) return null;
    const byArrival = (a, b) => a.arrival - b.arrival || a.changes - b.changes || a.rides - b.rides;
    if (byStops) return finished.sort((a, b) => a.stopCount - b.stopCount || byArrival(a, b))[0];
    const fastest = [...finished].sort(byArrival)[0];
    const fewest = [...finished].sort((a, b) => a.changes - b.changes || a.arrival - b.arrival || a.rides - b.rides)[0];
    return { fastest, fewest };
  }

  function describe(label, startTime, nextDay, backwards) {
    const legs = [];
    for (let current = label; current.previous; current = current.previous) {
      const { trip, stop, end, line, departure, arrival } = current.leg;
      const stops = [];
      for (let i = stop; i <= end; i += 2) stops.push(trip[i]);
      if (backwards) {
        legs.push({
          line,
          departure: daySeconds - arrival,
          arrival: daySeconds - departure,
          stops: stops.reverse(),
          direction: trip[0],
        });
      } else {
        legs.unshift({ line, departure, arrival, stops, direction: trip.at(-2) });
      }
    }
    const arrival = legs.at(-1).arrival;
    const departure = backwards ? legs[0].departure : startTime;
    return {
      legs,
      arrival,
      duration: arrival + nextDay * daySeconds - departure,
      changes: label.changes,
      stopCount: label.stopCount,
      nextDay: Boolean(nextDay),
    };
  }

  return function plan(from, to, weekday, time, { allowNextDay = true, arriveBy = false } = {}) {
    if (from === to) return null;
    // In reversed time, earliest arrival at the origin is the latest
    // feasible departure. Waiting and train-change rules work both ways.
    const start = arriveBy ? to : from;
    const end = arriveBy ? from : to;
    const startTime = arriveBy ? daySeconds - time : time;
    const lastDay = allowNextDay && !arriveBy ? 1 : 0;
    for (let nextDay = 0; nextDay <= lastDay; nextDay++) {
      const serviceDay = (weekday + nextDay) % 7;
      const ready = nextDay ? 0 : startTime;
      const routes = search(start, end, serviceDay, ready, arriveBy);
      if (!routes) continue;
      const shortest = search(start, end, serviceDay, ready, arriveBy, true);
      return {
        fastest: describe(routes.fastest, startTime, nextDay, arriveBy),
        fewest: describe(routes.fewest, startTime, nextDay, arriveBy),
        shortest: describe(shortest, startTime, nextDay, arriveBy),
      };
    }
    return null;
  };
}
