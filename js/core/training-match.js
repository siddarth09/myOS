/**
 * What a watch recorded, as training: which imported runs are new, which planned session each one covers, and
 * time on feet. Pure, and it only reads: nothing here writes a run, so the offer gate is not involved.
 *
 * Rules
 * - An imported run repeats a hand-logged one when they share a day and either the distances are within
 *   15% (or 0.5 km) or the times are within a quarter (or 10 minutes). Then only the hand-logged one counts.
 * - An imported run covers the planned run of its day when it is at least 60% of the planned distance.
 *   A race needs 20 km. One run covers one session, and a session with a hand-logged run is left alone.
 * - A trek session is covered on its own day by the right kind of activity: see TREK_FITS.
 */
import { addDays, startOfWeek } from '../util/dates.js';

const num = (v) => Number(v) || 0;
const live = (rows) => (rows ?? []).filter((r) => !r.deleted_at);
const near = (a, b, share, least) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(least, Math.max(a, b) * share);
const NO_RUN = ['rest', 'cross'];
const RUN_SHARE = 0.6;
/** Watches measure a half marathon a little short or long. */
export const RACE_KM = 20;

/** Any stair machine or step workout. Google files them under several names. */
const STAIRS = /^(STAIR|STEP_)/;
export const isStairs = (w) => STAIRS.test(w.activity ?? '');
/** Climbing on a machine is stairs, not a hike. */
const isHike = (w) => w.kind === 'hike' && !isStairs(w);

const sameRun = (run, hand) => run.date === hand.date
  && (near(num(run.distance_km), num(hand.distance_km), 0.15, 0.5) || near(num(run.duration_s), num(hand.duration_s), 0.25, 600));

/**
 * Every run that counts: the hand-logged ones, and the recorded ones that do not repeat them. Newest first.
 * @param {{ runs: object[], workouts: object[] }} o
 * @returns {object[]} rows shaped like `runs`; recorded ones have imported: true, and their heart rate and climb
 */
export function allRuns({ runs, workouts }) {
  const hand = live(runs);
  const taken = new Set();
  const recorded = live(workouts).filter((w) => w.kind === 'run' && num(w.distance_km) > 0).map((w) => ({
    id: w.id, date: w.date, distance_km: num(w.distance_km), duration_s: w.duration_min ? Math.round(w.duration_min * 60) : null, kind: null,
    avg_hr: w.avg_hr ?? null, max_hr: w.max_hr ?? null, elevation_m: w.elevation_m ?? null, source: w.source ?? null, started_at: w.started_at ?? null, imported: true,
  })).filter((run) => {
    const match = hand.find((r) => !taken.has(r.id) && sameRun(run, r));
    if (match) taken.add(match.id);
    return !match;
  });
  return [...hand, ...recorded].sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
}

/**
 * The planned run each recorded run covers.
 * @param {object[]} sessions run_plan_sessions @param {object[]} runs from allRuns()
 * @returns {Map<string, object>} session id → run
 */
export function matchRuns(sessions, runs) {
  const linked = new Set(runs.map((r) => r.plan_session_id).filter(Boolean));
  const used = new Set();
  const found = new Map();
  for (const s of live(sessions)) {
    if (NO_RUN.includes(s.kind) || s.completed_run_id || linked.has(s.id)) continue;
    const target = num(s.target_km);
    const least = s.kind === 'race' ? RACE_KM : target * RUN_SHARE;
    const [best] = runs.filter((r) => r.imported && !used.has(r.id) && r.date === s.date && r.distance_km >= least)
      .sort((a, b) => Math.abs(a.distance_km - target) - Math.abs(b.distance_km - target));
    if (!best) continue;
    used.add(best.id);
    found.set(s.id, best);
  }
  return found;
}

/** The plan with recorded runs filled in as completed, for display and progress. Never save these rows. */
export function withRecordedRuns(sessions, runs) {
  const found = matchRuns(sessions, runs);
  return sessions.map((s) => (found.has(s.id) ? { ...s, completed_run_id: found.get(s.id).id, recorded: true } : s));
}

/** Recorded walks, newest first. */
export const allWalks = (workouts) => live(workouts).filter((w) => w.kind === 'walk').sort((a, b) => (a.date < b.date ? 1 : -1));

/** Longer than this, a walk trains for the trek like a hike does. */
const LONG_WALK_MIN = 60;
const TREK_FITS = {
  stairs: [isStairs, 0.6],
  weighted_hike: [(w) => isHike(w) || (w.kind === 'walk' && num(w.duration_min) >= LONG_WALK_MIN), 0.6],
  back_to_back: [(w) => isHike(w) || (w.kind === 'walk' && num(w.duration_min) >= LONG_WALK_MIN), 0.6],
  cardio_base: [(w) => ['run', 'walk', 'hike', 'other'].includes(w.kind), 0.6],
  strength: [(w) => w.kind === 'gym', 0.5],
};

/**
 * The trek session each recorded activity covers. Only imported activities with a known length are matched;
 * the pack is not recorded, so it stays for Sid to add.
 * @param {object[]} sessions trek_plan_sessions @param {object[]} workouts
 * @returns {Map<string, object>} session id → workout
 */
export function matchTrek(sessions, workouts) {
  const used = new Set();
  const found = new Map();
  const recorded = live(workouts).filter((w) => w.source && num(w.duration_min) > 0);
  for (const s of live(sessions)) {
    const [fits, share] = TREK_FITS[s.kind] ?? [];
    if (!fits || s.completed) continue;
    const least = num(s.target?.minutes) * share;
    const [best] = recorded.filter((w) => !used.has(w.id) && w.date === s.date && fits(w) && num(w.duration_min) >= least)
      .sort((a, b) => num(b.duration_min) - num(a.duration_min));
    if (!best) continue;
    used.add(best.id);
    found.set(s.id, best);
  }
  return found;
}

/** The trek plan with recorded activities filled in as completed. Never save these rows. */
export function withRecordedTrek(sessions, workouts) {
  const found = matchTrek(sessions, workouts);
  return sessions.map((s) => (found.has(s.id) ? { ...s, completed: true, recorded: found.get(s.id) } : s));
}

const sum = (rows, column) => rows.reduce((total, r) => total + num(r[column]), 0);

/** The larger of two values that may be unknown. */
const most = (a, b) => (a === null || b === null ? a ?? b : Math.max(a, b));

/**
 * Time on feet per week, from runs, walks, hikes and stairs. Floors come from the daily totals, which include
 * every staircase. Climb is the larger of the daily totals and what the activities recorded: either can miss some.
 * @param {{ runs: object[], workouts: object[], days: object[], todayIso: string, weeks?: number }} o runs: hand-logged
 * @returns {{ week: string, minutes: number, km: number, climb: number|null, floors: number|null }[]} oldest first
 */
export function weeksOnFeet({ runs, workouts, days, todayIso, weeks = 8 }) {
  const active = [
    ...allRuns({ runs, workouts }).map((r) => ({ date: r.date, minutes: num(r.duration_s) / 60, km: r.distance_km, climb: r.elevation_m })),
    ...live(workouts).filter((w) => ['walk', 'hike'].includes(w.kind) || isStairs(w)).map((w) => ({ date: w.date, minutes: w.duration_min, km: w.distance_km, climb: w.elevation_m })),
  ];
  const monday = startOfWeek(todayIso);
  return Array.from({ length: weeks }, (_, i) => addDays(monday, 7 * (i - weeks + 1))).map((week) => {
    const within = (r) => r.date >= week && r.date <= addDays(week, 6);
    const [mine, daily] = [active.filter(within), live(days).filter(within)];
    const known = (rows, column) => (rows.some((r) => r[column] !== null && r[column] !== undefined) ? Math.round(sum(rows, column)) : null);
    return { week, minutes: Math.round(sum(mine, 'minutes')), km: Math.round(sum(mine, 'km') * 10) / 10, climb: most(known(daily, 'elevation_m'), known(mine, 'climb')), floors: known(daily, 'floors') };
  });
}

/** Hikes, stair sessions and walks of an hour or more since a day, newest first. */
export const longEfforts = (workouts, fromIso) => live(workouts)
  .filter((w) => w.date >= fromIso && (w.kind === 'hike' || isStairs(w) || (w.kind === 'walk' && num(w.duration_min) >= LONG_WALK_MIN)))
  .sort((a, b) => (a.date < b.date ? 1 : -1));
