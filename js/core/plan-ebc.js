/**
 * Everest Base Camp training plan (CLAUDE.md §6.2), counted back from the trek start.
 *
 * Calendar weeks (Monday–Sunday), numbered 1.. from the week that contains startDate.
 * When the half-marathon plan is running in the same week, its runs count as this plan's cardio,
 * Monday stays free in both plans, and the weekend is shared: the long run keeps its day and the hike
 * takes the other one. The half plan's cutback weeks are also this plan's easier weeks, so load really drops.
 */
import { addDays, diffDays, isValidIso, startOfWeek, weekday } from '../util/dates.js';
import { describe } from './plan-ebc-text.js';

const TAPER_DAYS = 14;
const LONG_TREK_KINDS = ['weighted_hike', 'back_to_back'];
const LONG_RUN_KINDS = ['long', 'race'];
const HARD_RUN_KINDS = [...LONG_RUN_KINDS, 'tempo', 'intervals'];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (from, to, t) => from + (to - from) * clamp(t, 0, 1);
const to5 = (n) => Math.round(n / 5) * 5;
const to15 = (n) => Math.round(n / 15) * 15;

/** Weeks per phase for the weeks before the taper. Short plans keep a little of everything. */
function phaseLengths(trainingWeeks) {
  const peak = [[14, 4], [8, 3], [5, 2], [3, 1]].find(([min]) => trainingWeeks >= min)?.[1] ?? 0;
  const build = Math.min(12, Math.round((trainingWeeks - peak) * 0.6));
  return { base: trainingWeeks - peak - build, build, peak };
}

/** Phase, position within it, and whether this is an easier week. */
function weekShape(index, lengths) {
  const { base, build, peak } = lengths;
  if (index < base) return { phase: 'base', t: index / Math.max(1, base - 1), easier: index % 4 === 3 };
  if (index < base + build) {
    const i = index - base;
    return { phase: 'build', t: i / Math.max(1, build - 1), easier: i % 4 === 3 };
  }
  if (index < base + build + peak) {
    const i = index - base - build;
    // The second peak week is a single hike, so the biggest weekends start from fresh legs.
    return { phase: 'peak', t: i / Math.max(1, peak - 1), easier: i === 1 && peak > 2 };
  }
  return { phase: 'taper', t: 0, easier: true };
}

/** Session targets for a week. Hikes are shorter when the half plan is running too. */
function weekTargets({ phase, t, easier }, { withHalf, short }) {
  const ease = easier ? 0.75 : 1;
  const topPack = short ? 8 : 12;
  const buildPack = Math.round(lerp(5, topPack - 2, t));
  const peak = phase === 'peak';
  const buildHike = lerp(105, short ? 150 : withHalf ? 180 : 240, t);
  const peakHike = withHalf ? lerp(195, 240, t) : short ? lerp(195, 240, t) : lerp(240, 360, t);
  const peakStairs = short || withHalf ? 40 : 50;
  return {
    cardio: { minutes: to5(lerp(35, 50, phase === 'base' ? t : 1) * ease) },
    longCardio: { minutes: to5(lerp(50, 90, phase === 'base' ? t : 1) * ease) },
    strength: { minutes: to5(lerp(35, 50, phase === 'base' ? t : 1) * ease) },
    lightStrength: { minutes: 25 },
    stairs: {
      minutes: to5((peak ? peakStairs : lerp(25, short ? 35 : 40, t)) * ease),
      pack_kg: peak ? topPack - 2 : buildPack,
      floors: to5((peak ? peakStairs * 1.6 : lerp(30, short ? 50 : 65, t)) * ease),
    },
    hike: {
      minutes: to15((peak ? 210 : buildHike) * ease),
      pack_kg: peak ? topPack - 2 : buildPack,
    },
    pairDay: { minutes: to15(peakHike), pack_kg: Math.round(lerp(topPack - 2, topPack, t)) },
    shortStairs: { minutes: 20, pack_kg: 0, floors: 25 },
    walk: { minutes: 75 },
  };
}

/** Session per weekday (0 = Sunday), before the calendar rules below move or drop anything. */
function weekTemplate({ phase, easier }, target, { withHalf }) {
  const s = (kind, tag, key) => ({ kind, tag, target: target[key] });
  const strength = s('strength', 'strength', 'strength');
  const light = s('strength', 'lightStrength', 'lightStrength');
  const cardio = s('cardio_base', 'cardio', 'cardio');
  const stairs = s('stairs', 'stairs', 'stairs');
  if (phase === 'taper') {
    const shortStairs = s('stairs', 'shortStairs', 'shortStairs');
    const walk = s('cardio_base', 'walk', 'walk');
    return withHalf ? { 3: shortStairs, weekend: walk } : { 2: cardio, 4: shortStairs, weekend: walk };
  }
  if (phase === 'base') {
    return withHalf
      ? { 3: strength, 5: light }
      : { 1: strength, 2: cardio, 4: cardio, 5: strength, 6: s('cardio_base', 'longCardio', 'longCardio') };
  }
  const hike = s('weighted_hike', 'hike', 'hike');
  if (phase === 'build') {
    if (withHalf) return { 3: stairs, 5: light, weekend: easier ? null : hike };
    return { 1: strength, 2: cardio, 3: stairs, 4: cardio, weekend: hike };
  }
  const weekend = easier ? hike : s('back_to_back', 'pair', 'pairDay');
  return withHalf ? { 3: stairs, weekend } : { 2: cardio, 3: stairs, 4: strength, weekend };
}

/**
 * Turns the weekend entry into dated sessions around any long run or race on that weekend.
 * @returns {Record<number, object>} additions keyed by weekday
 */
function placeWeekend(entry, sat, runOn) {
  if (!entry) return {};
  const isLong = (iso) => LONG_RUN_KINDS.includes(runOn(iso));
  const satLong = isLong(sat);
  const sunLong = isLong(addDays(sat, 1));
  if (satLong && sunLong) return {};
  const free = satLong ? 0 : 6;
  if (entry.kind !== 'back_to_back') return { [free]: entry };
  if (satLong || sunLong) return { [free]: { ...entry, tag: satLong ? 'pairAfterRun' : 'pairBeforeRun' } };
  return { 6: { ...entry, tag: 'pairFirst' }, 0: { ...entry, tag: 'pairSecond', target: { ...entry.target, minutes: to15(entry.target.minutes * 0.8) } } };
}

/**
 * @param {{ trekStart: string, startDate: string, halfSessions?: { date: string, kind: string }[] }} options
 * @returns {{ sessions: { date: string, weekNo: number, kind: string, target: object, description: string }[],
 *   mode: 'full'|'compressed'|'finish_safely', weeks: number }} `weeks` is the number of whole weeks available
 */
export function generateEbcPlan({ trekStart, startDate, halfSessions = [] }) {
  if (!isValidIso(trekStart) || !isValidIso(startDate) || startDate >= trekStart) {
    return { sessions: [], mode: 'finish_safely', weeks: 0 };
  }
  const daysOut = diffDays(startDate, trekStart);
  const weeks = Math.floor(daysOut / 7);
  const mode = weeks >= 16 ? 'full' : weeks >= 8 ? 'compressed' : 'finish_safely';
  const taperFrom = addDays(trekStart, -TAPER_DAYS);

  const runs = new Map((halfSessions ?? []).filter((s) => !['rest', 'cross'].includes(s.kind)).map((s) => [s.date, s.kind]));
  const crossDays = new Set((halfSessions ?? []).filter((s) => s.kind === 'cross').map((s) => s.date));
  const runOn = (iso) => runs.get(iso);
  const races = [...runs].filter(([, kind]) => kind === 'race').map(([date]) => date);
  /** Race week and the week after it carry no loaded trek work, and hikes shrink while the half plan tapers. */
  const raceWindow = (iso) => {
    const before = races.filter((race) => race >= iso).map((race) => diffDays(iso, race));
    if (before.some((n) => n <= 6)) return 'before';
    if (before.some((n) => n <= 14)) return 'taper';
    return races.some((race) => iso > race && diffDays(race, iso) <= 7) ? 'after' : null;
  };

  const firstMonday = startOfWeek(startDate);
  const mondays = [];
  for (let m = firstMonday; m < trekStart; m = addDays(m, 7)) mondays.push(m);
  // A week tapers as a whole once its weekend reaches into the last two weeks.
  const trainingWeeks = mondays.filter((m) => addDays(m, 6) < taperFrom).length;
  const lengths = phaseLengths(trainingWeeks);

  const sessions = [];
  let previous = null; // yesterday's trek session
  mondays.forEach((monday, index) => {
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const withHalf = days.filter(runOn).length >= 2;
    const shape = weekShape(index, lengths);
    if (withHalf && crossDays.size && shape.phase !== 'taper') shape.easier = days.some((d) => crossDays.has(d));
    const { weekend, ...template } = weekTemplate(
      shape, weekTargets(shape, { withHalf, short: mode === 'finish_safely' }), { withHalf });
    Object.assign(template, placeWeekend(weekend, days[5], runOn));

    for (const date of days) {
      if (date < startDate || date >= trekStart) continue;
      const planned = template[weekday(date)] ?? null;
      const session = applyDayRules(planned, { date, run: runOn(date), previous, runBefore: runOn(addDays(date, -1)), window: raceWindow(date), trekStart });
      previous = session;
      if (!session && (runOn(date) || crossDays.has(date))) continue; // the half plan already fills this day
      const { kind, tag, target } = session ?? { kind: 'rest', tag: diffDays(date, trekStart) <= 2 ? 'packing' : 'rest', target: {} };
      sessions.push({
        date, weekNo: index + 1, kind, target,
        description: describe(tag, { target, phase: shape.phase, week: index, date, withHalf, easier: shape.easier }),
      });
    }
  });
  return { sessions, mode, weeks };
}

/** Drops or lightens a planned session that would land badly on this particular day. */
function applyDayRules(planned, { date, run, previous, runBefore, window, trekStart }) {
  if (!planned || diffDays(date, trekStart) <= 2) return null; // travel and packing
  const isHike = LONG_TREK_KINDS.includes(planned.kind);
  const isLegWork = planned.kind === 'stairs' || planned.kind === 'strength';
  if (window === 'before') return null;
  if (window === 'after') {
    const walkable = isHike || planned.kind === 'cardio_base';
    return walkable && !run && !LONG_RUN_KINDS.includes(runBefore)
      ? { kind: 'cardio_base', tag: 'recoveryWalk', target: { minutes: 45 } } : null;
  }
  if (isHike && LONG_RUN_KINDS.includes(run)) return null;
  const afterLongDay = LONG_TREK_KINDS.includes(previous?.kind) || LONG_RUN_KINDS.includes(runBefore);
  if (isLegWork && (afterLongDay || HARD_RUN_KINDS.includes(run))) return null;
  if (planned.kind === 'cardio_base' && run) return null;
  if (window === 'taper' && planned.kind === 'stairs') return { kind: 'stairs', tag: 'shortStairs', target: { minutes: 20, pack_kg: 0, floors: 25 } };
  if (window === 'taper' && isHike) return { kind: 'weighted_hike', tag: 'raceTaperHike', target: { minutes: 90, pack_kg: 5 } };
  return planned;
}
