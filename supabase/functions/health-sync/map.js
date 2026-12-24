/** Hevy and Google Health records as rows of this app. Pure: no network, no database, runs in Deno and Node. */
import { deterministicId, editStamp, ms } from './ids.js';

const MAX_MINUTES = 1440;
/** A watch also records crossing a car park. A walk under this is left to the step count. */
export const MIN_WALK_MINUTES = 5;

export const finite = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const within = (v, min, max) => { const n = finite(v); return n !== null && n >= min && n <= max ? n : null; };
export const round = (n, digits) => (n === null ? null : Math.round(n * 10 ** digits) / 10 ** digits);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const formatters = new Map();
/** The calendar day of an instant in a timezone. An unknown timezone falls back to New York. */
export function localDate(instant, timezone) {
  if (!formatters.has(timezone)) {
    const make = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    let formatter;
    try { formatter = make(timezone || 'America/New_York'); } catch { formatter = make('America/New_York'); }
    formatters.set(timezone, formatter);
  }
  return formatters.get(timezone).format(new Date(instant));
}

/** Whole minutes between two instants, or null when that is not a believable workout length. */
function minutesBetween(start, end) {
  const n = Math.round((ms(end) - ms(start)) / 60000);
  return n >= 1 && n <= MAX_MINUTES ? n : null;
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** What the sets table has no column for, as text: '1:00', '400 m', '2.1 km in 12:30', '50 floors or steps'. */
function measured(set) {
  const time = finite(set.duration_seconds) > 0 && clock(Math.round(set.duration_seconds));
  const amount = [
    finite(set.distance_meters) > 0 && (set.distance_meters >= 1000 ? `${round(set.distance_meters / 1000, 2)} km` : `${round(finite(set.distance_meters), 0)} m`),
    finite(set.custom_metric) > 0 && `${round(finite(set.custom_metric), 0)} floors or steps`,
  ].filter(Boolean).join(' ');
  return amount && time ? `${amount} in ${time}` : amount || time || '';
}

const byIndex = (a, b) => (a.index ?? 0) - (b.index ?? 0);

/**
 * A Hevy workout. Sets with neither reps nor weight (planks, cardio) have no place in workout_sets,
 * so their times and distances go in the notes under the workout's title.
 * @returns {{ id: string, externalId: string, stamp: string, row: object, sets: object[] }|null} null when it has no id or start
 */
export function hevyWorkout(userId, workout, { timezone, nowMs } = {}) {
  if (!workout?.id || !Number.isFinite(Date.parse(workout.start_time ?? ''))) return null;
  const externalId = String(workout.id);
  const id = deterministicId(userId, 'workouts', 'hevy', externalId);
  const stamp = editStamp(workout.updated_at ?? workout.created_at ?? workout.start_time, nowMs);
  const sets = [];
  const extra = [];
  for (const [e, exercise] of [...(workout.exercises ?? [])].sort(byIndex).entries()) {
    const name = text(exercise.title, 80) || 'Exercise';
    const measures = [];
    for (const [s, set] of [...(exercise.sets ?? [])].sort(byIndex).entries()) {
      const reps = within(set.reps, 0, 100000);
      const weight = within(set.weight_kg, 0, 5000);
      if (measured(set)) measures.push(measured(set));
      if (reps === null && !weight) continue;
      sets.push({
        id: deterministicId(userId, 'workout_sets', id, e, s), user_id: userId, workout_id: id, exercise: name, set_no: sets.length + 1,
        reps: round(reps, 0), weight_kg: round(weight, 3), rpe: within(set.rpe, 0, 10), edited_at: stamp, deleted_at: null,
      });
    }
    if (measures.length) extra.push(`${name}: ${measures.join(', ')}`);
  }
  const notes = [text(workout.title, 200), text(workout.description, 2000), ...extra].filter(Boolean).join('\n');
  return {
    id, externalId, stamp, sets,
    row: {
      id, user_id: userId, date: localDate(workout.start_time, timezone), kind: 'gym', duration_min: minutesBetween(workout.start_time, workout.end_time),
      notes: notes || null, source: 'hevy', external_id: externalId, started_at: new Date(workout.start_time).toISOString(), edited_at: stamp, deleted_at: null,
    },
  };
}

/** A Hevy body measurement as { date, values }, or null when it has nothing this app keeps. */
export function hevyBody(m) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(m?.date ?? '')) return null;
  return bodyDay(m.date.slice(0, 10), {
    weight_kg: round(within(m.weight_kg, 20, 300), 2), waist_cm: within(m.waist, 20, 250), chest_cm: within(m.chest_cm, 20, 250),
    arm_cm: within(m.right_bicep_cm ?? m.left_bicep_cm, 10, 100), thigh_cm: within(m.right_thigh ?? m.left_thigh, 10, 150),
  });
}

function bodyDay(date, all) {
  const values = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null));
  return Object.keys(values).length ? { date, values } : null;
}

// Google Health

const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => (d?.year && d.month && d.day ? `${d.year}-${pad(d.month)}-${pad(d.day)}` : null);

/** The day on Sid's clock where he was: Google's own civil time, else its UTC offset, else his timezone setting. */
function civilDate(civil, instant, offset, timezone) {
  const given = isoDate(civil?.date);
  if (given) return given;
  const seconds = /^(-?\d+(?:\.\d+)?)s$/.exec(offset ?? '')?.[1];
  return seconds === undefined ? localDate(instant, timezone) : new Date(ms(instant) + Number(seconds) * 1000).toISOString().slice(0, 10);
}

const words = (list) => new Set(list.trim().split(/\s+/));
const GYM = words(`STRENGTH_TRAINING WEIGHTLIFTING WEIGHTS WEIGHT_MACHINES FREE_WEIGHTS POWERLIFTING OLYMPIC_WEIGHTLIFTING FUNCTIONAL_STRENGTH_TRAINING
  BODY_WEIGHT CALISTHENICS CIRCUIT_TRAINING CROSSFIT CROSS_TRAINING CORE_TRAINING RESISTANCE_BANDS SANDBAG_TRAINING ISOMETRIC_TRAINING TRX HIIT
  TABATA_WORKOUT INTERVAL_WORKOUT BOOTCAMP PLYOMETRICS BATTLE_ROPES SLED_PUSH HYROX F45_TRAINING BODY_FIT_TRAINING WORKOUT CARDIO_WORKOUT AEROBIC_WORKOUT`);
const RUN = words('RUNNING TREADMILL TRACK_RUN TRAIL_RUN INCLINE_RUN STROLLER_RUN ULTRA_RUNNING SKYRUNNING');
const HIKE = words('HIKING BACKPACKING MOUNTAINEERING RUCKING SNOWSHOEING WALK_WITH_WEIGHTS INCLINE_WALK STAIRCLIMBER VIA_FERRATA');
const MOBILITY = words('YOGA STRETCHING MOBILITY_TRAINING PILATES PILATES_REFORMER MAT_PILATES CLUB_PILATES FOAM_ROLLING TAI_CHI SOMATIC_MOVEMENT PHYSICAL_THERAPY COREPOWER_YOGA');
const WALK = words('WALKING DOG_WALKING STROLLER_WALK TREADMILL_WALK POWER_WALKING NORDIC_WALKING RACE_WALKING');
/** Activities Google records that are not training. Meditation belongs to the Mind page. */
const NOT_TRAINING = words(`BABY_CARRYING CHILDCARE CLEANING COOKING DRIVING GROCERY_SHOPPING HOUSEHOLD_CHORES LAUNDRY SHOWERING TRAIN_TRAVEL ESPORTS PAINTING
  CARPENTRY HOME_IMPROVEMENT MUSICAL_PERFORMANCE MEDITATE PRANAYAMA SAUNA STEAM_ROOM COLD_PLUNGE CONTRAST_THERAPY RACE_CAR_DRIVING MOTORCYCLE
  ELECTRIC_SCOOTER DARTS BILLIARDS FISHING`);

/** @returns {'gym'|'run'|'walk'|'hike'|'mobility'|'other'|null} null: not a workout */
export function exerciseKind(type, minutes) {
  if (NOT_TRAINING.has(type)) return null;
  if (WALK.has(type)) return minutes >= MIN_WALK_MINUTES ? 'walk' : null;
  if (GYM.has(type)) return 'gym';
  if (RUN.has(type)) return 'run';
  if (HIKE.has(type)) return 'hike';
  return MOBILITY.has(type) || type?.startsWith('YOGA_') ? 'mobility' : 'other';
}

export const seconds = (duration) => finite(/^(\d+(?:\.\d+)?)s$/.exec(duration ?? '')?.[1]);

/** @returns {{ id: string, externalId: string, stamp: string, row: object }|null} null when it is not a workout */
export function googleExercise(userId, point, { timezone, units = 'km', nowMs } = {}) {
  const x = point?.exercise;
  const { startTime, startUtcOffset, endTime, civilStartTime } = x?.interval ?? {};
  if (!Number.isFinite(Date.parse(startTime ?? ''))) return null;
  const active = seconds(x.activeDuration);
  const minutes = active >= 30 && active <= MAX_MINUTES * 60 ? Math.max(1, Math.round(active / 60)) : minutesBetween(startTime, endTime);
  const kind = exerciseKind(x.exerciseType, minutes ?? 0);
  if (!kind || !minutes) return null;
  const externalId = (point.dataPointName ?? point.name ?? '').split('/').pop() || `start:${startTime}`;
  const id = deterministicId(userId, 'workouts', 'google_health', externalId);
  const stamp = editStamp(x.updateTime ?? x.createTime ?? endTime, nowMs);
  const m = x.metricsSummary ?? {};
  const km = finite(m.distanceMillimeters) / 1e6;
  const distance = km >= 0.1 && (units === 'mi' ? `${round(km / 1.609344, 2)} mi` : `${round(km, 2)} km`);
  const notes = [[text(x.displayName, 200), distance].filter(Boolean).join(', '), text(x.notes, 2000)].filter(Boolean).join('\n');
  return {
    id, externalId, stamp, endsAt: ms(endTime) || ms(startTime) + minutes * 60000,
    row: {
      id, user_id: userId, date: civilDate(civilStartTime, startTime, startUtcOffset, timezone), kind, duration_min: minutes, notes: notes || null,
      source: 'google_health', external_id: externalId, started_at: new Date(startTime).toISOString(), edited_at: stamp, deleted_at: null,
      activity: text(x.exerciseType, 60) || null, distance_km: km > 0 ? round(within(km, 0, 1000), 3) : null, avg_hr: round(within(m.averageHeartRateBeatsPerMinute, 25, 250), 0),
      kcal: round(within(m.caloriesKcal, 1, 20000), 0), elevation_m: round(within(finite(m.elevationGainMillimeters) === null ? null : m.elevationGainMillimeters / 1000, 0, 20000), 0),
      zone_min: round(within(m.activeZoneMinutes, 0, 2 * MAX_MINUTES), 0),
    },
  };
}

/** The length of one heart rate window: short enough to sit inside a walk, long enough for one request per two weeks. */
export const RATE_WINDOW_S = 300;

/**
 * An activity's record has an average heart rate but no maximum, so that comes from the heart rate roll-up around it.
 * A window counts when at least half of it lies inside the activity. Without windows the column is left out, not emptied.
 * @param {object[]|null} windows
 */
export function addMaxRates(candidates, windows) {
  if (!windows) return;
  const spans = windows.map((w) => ({ start: ms(w.startTime), end: ms(w.endTime), max: within(w.heartRate?.beatsPerMinuteMax, 25, 250) })).filter((w) => w.max !== null && w.end > w.start);
  for (const { row, endsAt } of candidates) {
    const [from, to] = [ms(row.started_at), endsAt];
    const inside = spans.filter((w) => Math.min(w.end, to) - Math.max(w.start, from) >= (w.end - w.start) / 2);
    row.max_hr = inside.length ? round(Math.max(...inside.map((w) => w.max)), 0) : null;
  }
}

const ASLEEP = new Set(['ASLEEP', 'LIGHT', 'DEEP', 'REM']);

/** Hours asleep. Time in bed is used only when the source recorded no stages at all. */
export function hoursAsleep(sleep) {
  let minutes = finite(sleep.summary?.minutesAsleep);
  if (!minutes && sleep.stages?.length) {
    minutes = sleep.stages.filter((s) => ASLEEP.has(s.type)).reduce((sum, s) => sum + (ms(s.endTime) - ms(s.startTime)) / 60000, 0);
  } else if (!minutes) minutes = (ms(sleep.interval?.endTime) - ms(sleep.interval?.startTime)) / 60000;
  const hours = minutes / 60;
  return hours > 0 && hours <= 24 ? round(hours, 2) : null;
}

/** The main sleep of each wake date. Naps never count, not even on a day with nothing else. */
function mainSleeps(points, { timezone } = {}) {
  const best = new Map();
  for (const { sleep } of points) {
    const { endTime, endUtcOffset, civilEndTime } = sleep?.interval ?? {};
    if (!Number.isFinite(Date.parse(endTime ?? '')) || sleep.metadata?.nap) continue;
    const hours = hoursAsleep(sleep);
    if (hours === null) continue;
    const night = { date: civilDate(civilEndTime, endTime, endUtcOffset, timezone), hours, sleep, main: Boolean(sleep.metadata?.mainSleep) };
    const known = best.get(night.date);
    if (!known || (night.main !== known.main ? night.main : night.hours > known.hours)) best.set(night.date, night);
  }
  return [...best.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** @returns {{ date: string, hours: number }[]} */
export const nights = (points, settings) => mainSleeps(points, settings).map(({ date, hours }) => ({ date, hours }));

/** Minutes of each stage of the main sleep, for nights whose stages were recorded. @returns {{ date: string, values: object }[]} */
export function sleepStages(points, settings) {
  return mainSleeps(points, settings).flatMap(({ date, sleep }) => {
    const minutes = (type) => {
      const known = finite(sleep.summary?.stagesSummary?.find((s) => s.type === type)?.minutes);
      const parts = (sleep.stages ?? []).filter((s) => s.type === type);
      return known ?? (parts.length ? Math.round(parts.reduce((sum, s) => sum + (ms(s.endTime) - ms(s.startTime)) / 60000, 0)) : null);
    };
    const [deep, rem, light] = ['DEEP', 'REM', 'LIGHT'].map(minutes);
    if (deep === null && rem === null && light === null) return [];
    const inBed = finite(sleep.summary?.minutesInSleepPeriod) ?? Math.round((ms(sleep.interval.endTime) - ms(sleep.interval.startTime)) / 60000);
    const all = { sleep_deep_min: deep, sleep_rem_min: rem, sleep_light_min: light, sleep_awake_min: finite(sleep.summary?.minutesAwake) ?? minutes('AWAKE'), sleep_in_bed_min: inBed };
    return [bodyDay(date, Object.fromEntries(Object.entries(all).map(([c, v]) => [c, within(v, 0, MAX_MINUTES)])))].filter(Boolean);
  });
}

/** The last weigh-in of each day and its resting heart rate, as one entry per day. @returns {{ date: string, values: object }[]} */
export function googleBody(weights, heartRates, { timezone } = {}) {
  const days = new Map();
  const put = (date, column, value, at = 0) => {
    if (!date || value === null) return;
    const day = days.get(date) ?? { values: {}, at: {} };
    if (at < (day.at[column] ?? 0)) return;
    day.values[column] = value;
    day.at[column] = at;
    days.set(date, day);
  };
  for (const { weight } of weights) {
    const { physicalTime, utcOffset, civilTime } = weight?.sampleTime ?? {};
    if (!Number.isFinite(Date.parse(physicalTime ?? ''))) continue;
    put(civilDate(civilTime, physicalTime, utcOffset, timezone), 'weight_kg', round(within(finite(weight.weightGrams) / 1000, 20, 300), 2), ms(physicalTime));
  }
  for (const { dailyRestingHeartRate: rate } of heartRates) put(isoDate(rate?.date), 'resting_hr', round(within(rate?.beatsPerMinute, 25, 200), 0));
  return [...days].map(([date, { values }]) => ({ date, values })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** @returns {{ date: string, steps: number }[]} days with at least one step */
export function dailySteps(rollups) {
  return rollups.map((r) => ({ date: isoDate(r?.civilStartTime?.date), steps: round(within(r?.steps?.countSum, 1, 1e6), 0) })).filter((d) => d.date && d.steps);
}
