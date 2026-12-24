/**
 * Daily signals from Google Health: which data type fills which columns of health_days. Each type keeps its own
 * place in the cursor, so a new one reads its 90 days on an account that has been syncing for months, and one that
 * is missing or refused is simply asked again next time.
 */
import { ProviderError } from './http.js';
import { addDays } from './ids.js';
import { finite, isoDate, round, seconds, within } from './map.js';
import { planDays } from './plan.js';

const AT_ONCE = 5;
const DAY_MINUTES = 1440;
const whole = (v, max) => round(within(v, 0, max), 0);
const one = (v, min, max, digits = 1) => round(within(v, min, max), digits);
const over = (v, by) => (finite(v) === null ? null : finite(v) / by);

const byLevel = (list, level) => whole((list ?? []).find((x) => x.activityLevel === level)?.activeMinutesSum, DAY_MINUTES);
const zone = (list, name) => whole(over(seconds((list ?? []).find((x) => x.heartRateZone === name)?.duration), 60), DAY_MINUTES);
/** Google leaves out a zone without minutes. */
const zoneMinutes = (v) => {
  const parts = [v.sumInFatBurnHeartZone, v.sumInCardioHeartZone, v.sumInPeakHeartZone].map(finite).filter((n) => n !== null);
  return parts.length ? whole(parts.reduce((a, b) => a + b, 0), 2 * DAY_MINUTES) : null;
};

/**
 * type: Google's name in the path. key: its field in the answer. scope: see oauth.js. days: the longest range of
 * one roll-up request; without it the type has one record per day and is read as a list.
 */
export const SIGNALS = [
  { type: 'distance', key: 'distance', scope: 'activity', days: 90, read: (v) => ({ distance_km: one(over(v.millimetersSum, 1e6), 0, 1000, 3) }) },
  { type: 'floors', key: 'floors', scope: 'activity', days: 90, read: (v) => ({ floors: whole(v.countSum, 5000) }) },
  { type: 'altitude', key: 'altitude', scope: 'activity', days: 90, read: (v) => ({ elevation_m: whole(over(v.gainMillimetersSum, 1000), 20000) }) },
  { type: 'active-zone-minutes', key: 'activeZoneMinutes', scope: 'activity', days: 90, read: (v) => ({ active_zone_min: zoneMinutes(v) }) },
  { type: 'active-minutes', key: 'activeMinutes', scope: 'activity', days: 14, read: ({ activeMinutesRollupByActivityLevel: l }) => ({ light_min: byLevel(l, 'LIGHT'), moderate_min: byLevel(l, 'MODERATE'), vigorous_min: byLevel(l, 'VIGOROUS') }) },
  { type: 'active-energy-burned', key: 'activeEnergyBurned', scope: 'activity', days: 90, read: (v) => ({ active_kcal: whole(v.kcalSum, 30000) }) },
  { type: 'total-calories', key: 'totalCalories', scope: 'activity', days: 14, read: (v) => ({ total_kcal: whole(v.kcalSum, 30000) }) },
  { type: 'time-in-heart-rate-zone', key: 'timeInHeartRateZone', scope: 'activity', days: 90, read: ({ timeInHeartRateZones: l }) => ({ zone_light_min: zone(l, 'LIGHT'), zone_moderate_min: zone(l, 'MODERATE'), zone_vigorous_min: zone(l, 'VIGOROUS'), zone_peak_min: zone(l, 'PEAK') }) },
  { type: 'run-vo2-max', key: 'runVo2Max', scope: 'activity', days: 90, read: (v) => ({ run_vo2_max: one(v.rateAvg, 5, 100) }) },
  { type: 'daily-vo2-max', key: 'dailyVo2Max', scope: 'activity', read: (v) => ({ vo2_max: one(v.vo2Max, 5, 100) }) },
  { type: 'daily-heart-rate-variability', key: 'dailyHeartRateVariability', scope: 'body', read: (v) => ({ hrv_ms: one(v.averageHeartRateVariabilityMilliseconds, 1, 500), hrv_deep_ms: one(v.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds, 1, 500) }) },
  { type: 'daily-oxygen-saturation', key: 'dailyOxygenSaturation', scope: 'body', read: (v) => ({ spo2_pct: one(v.averagePercentage, 50, 100), spo2_low_pct: one(v.lowerBoundPercentage, 50, 100) }) },
  { type: 'daily-respiratory-rate', key: 'dailyRespiratoryRate', scope: 'body', read: (v) => ({ respiratory_rate: one(v.breathsPerMinute, 4, 60) }) },
  { type: 'daily-sleep-temperature-derivations', key: 'dailySleepTemperatureDerivations', scope: 'body', read: (v) => ({ skin_temp_delta_c: finite(v.baselineTemperatureCelsius) === null || finite(v.nightlyTemperatureCelsius) === null ? null : one(v.nightlyTemperatureCelsius - v.baselineTemperatureCelsius, -10, 10, 2) }) },
  { type: 'body-fat', key: 'bodyFat', scope: 'body', days: 90, read: (v) => ({ body_fat_pct: one(v.bodyFatPercentageAvg, 1, 80) }) },
];

/** One type's records as { date, values }. @param {{ key: string, read: (v: object) => object }} signal */
export function signalDays({ key, read }, points) {
  return points.flatMap((p) => {
    const value = p?.[key];
    const date = isoDate(value?.date) ?? isoDate(p?.civilStartTime?.date);
    if (!value || !date) return [];
    const values = Object.fromEntries(Object.entries(read(value)).filter(([, v]) => v !== null));
    return Object.keys(values).length ? [{ date, values }] : [];
  });
}

/** Where a type starts reading: the recent days, further back after a break, or everything the first time. */
function since(upTo, oldest, recent) {
  const from = upTo ? [addDays(upTo, -2), recent].sort()[0] : oldest;
  return from > oldest ? from : oldest;
}

/**
 * Reads every granted type. A type that fails costs only itself.
 * @param {{ db: object, client: object, done: Record<string, string>, missing: Set<string>, today: string, oldest: string, recent: string }} o
 *   done: the last day each type has covered
 * @returns {Promise<{ done: Record<string, string>, refused: Record<string, string>, changed: boolean }>}
 */
export async function readSignals({ db, client, done, missing, today, oldest, recent }) {
  const queue = SIGNALS.filter((s) => !missing.has(s.scope));
  const [days, refused, next] = [[], {}, { ...done }];
  const worker = async () => {
    for (let signal = queue.shift(); signal; signal = queue.shift()) {
      const from = since(done[signal.type], oldest, recent);
      try {
        const points = signal.days ? await client.rollUp(signal.type, from, today, signal.days) : await client.daily(signal.type, from, today);
        days.push(...signalDays(signal, points));
        next[signal.type] = today;
      } catch (err) {
        if (!(err instanceof ProviderError)) throw err;
        refused[signal.type] = err.code;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  if (Object.keys(refused).length) console.warn('google types skipped', JSON.stringify(refused));
  return { done: next, refused, changed: await writeDays(db, days) };
}

/** @param {{ date: string, values: object }[]} days */
export async function writeDays(db, days) {
  if (!days.length) return false;
  const dates = days.map((d) => d.date).sort();
  const plan = planDays({ userId: db.userId, days, rows: await db.between('health_days', dates[0], dates.at(-1)) });
  await db.upsert('health_days', plan);
  return plan.length > 0;
}
