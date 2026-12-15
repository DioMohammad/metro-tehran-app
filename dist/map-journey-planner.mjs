import { daySeconds } from "./router.mjs";
import { maxWalkingLegMeters, nearestAccessPair, walkingRoute } from "./walking-router.mjs";

const stationAccessSeconds = 120;

export async function planMapJourney({ points, accesses, departure, plan, signal }) {
  const { from, to } = await nearestAccessPair(points, accesses, { signal });
  const limit = new Intl.NumberFormat("fa-IR").format(maxWalkingLegMeters / 1000);
  if (!from) throw new Error(`از مبدأ تا هیچ ایستگاهی مسیر پیاده در محدودهٔ ${limit} کیلومتر پیدا نشد.`);
  if (!to) throw new Error(`از هیچ ایستگاهی تا مقصد مسیر پیاده در محدودهٔ ${limit} کیلومتر پیدا نشد.`);

  if (from.station === to.station) {
    const direct = await walkingRoute(points.origin, points.destination, { signal });
    if (!direct) throw new Error(`بین دو نقطه مسیر مستقیم پیاده در محدودهٔ ${limit} کیلومتر پیدا نشد.`);
    return {
      from, to, walks: [direct], metro: null, start: departure.seconds,
      arrival: departure.seconds + direct.seconds,
    };
  }

  const access = from.walk;
  const egress = to.walk;

  const ready = departure.seconds + access.seconds + stationAccessSeconds;
  const dayOffset = Math.floor(ready / daySeconds);
  const metro = plan(from.station, to.station, (departure.weekday + dayOffset) % 7,
    ready % daySeconds)?.fastest;
  if (!metro) throw new Error("برای این دو ایستگاه در جدول حرکت، مسیر مترو پیدا نشد.");

  const serviceOffset = (dayOffset + Number(metro.nextDay)) * daySeconds;
  const arrival = metro.arrival + serviceOffset + stationAccessSeconds + egress.seconds;
  return {
    from, to, walks: [access, egress], metro, start: departure.seconds, arrival,
    firstTrain: metro.legs[0].departure + serviceOffset,
    lastTrain: metro.arrival + serviceOffset,
    stationAccessSeconds,
  };
}
