/**
 * Creates and regenerates the half-marathon and Everest training plans (CLAUDE.md §5.3 step 6, §6.3).
 * The generators in core/ are pure; this file loads their inputs and stores what they return.
 */
import { generateHalfPlan } from '../core/plan-half.js';
import { allRuns, matchRuns, matchTrek, RACE_KM } from '../core/training-match.js';
import { generateEbcPlan } from '../core/plan-ebc.js';
import { isUnlocked } from '../core/gate.js';
import { addDays, diffDays, startOfWeek, today as dayIn } from '../util/dates.js';
import { deterministicId } from '../util/id.js';

const LONG_RUNS = ['long', 'race'];
const LONG_TREK = ['weighted_hike', 'back_to_back'];
const NOT_TRAINING = ['rest', 'cross'];
/** Days into the trek window to start when no start date is picked: Dec 4 for the default window. */
const DEFAULT_START_OFFSET = 3;
const KEPT_UP_SHARE = 0.5;

/** Table, parent column, and what counts as "already done" for each plan. */
const HALF = { table: 'run_plan_sessions', parent: 'race_id', goal: 'half_marathon' };
const EBC = { table: 'trek_plan_sessions', parent: 'trek_id', goal: 'ebc' };

/** The day the Everest training counts back from. */
export const trekStartOf = (trek) => trek.planned_start ?? addDays(trek.window_start, DEFAULT_START_OFFSET);

/** Same-day pairs of a long run and a long hike, from `fromIso` on. @returns {string[]} dates */
export function findClashes(runSessions, trekSessions, fromIso) {
  const runDays = new Set(runSessions.filter((s) => LONG_RUNS.includes(s.kind)).map((s) => s.date));
  return trekSessions.filter((s) => s.date >= fromIso && !s.completed && LONG_TREK.includes(s.kind) && runDays.has(s.date)).map((s) => s.date);
}

/**
 * How a stored half plan was built. The mode is not a column, so it is read back from the sessions.
 * @returns {'full'|'compressed'|'finish_safely'|null}
 */
export function halfPlanMode(sessions) {
  const race = sessions.find((s) => s.kind === 'race');
  if (!race) return null;
  if (/planned walk breaks/.test(race.description ?? '')) return 'finish_safely';
  const first = sessions.reduce((min, s) => (s.date < min ? s.date : min), race.date);
  return diffDays(first, race.date) + 1 >= 16 * 7 ? 'full' : 'compressed';
}

/** @returns {'full'|'compressed'|'finish_safely'|null} */
export function ebcPlanMode(sessions, trekStart) {
  if (!sessions.length) return null;
  const first = sessions.reduce((min, s) => (s.date < min ? s.date : min), trekStart);
  const weeks = Math.floor(diffDays(first, trekStart) / 7);
  return weeks >= 16 ? 'full' : weeks >= 8 ? 'compressed' : 'finish_safely';
}

/** @returns {Promise<{ halfExists: boolean, ebcExists: boolean }>} */
export async function planSummary(repo) {
  const [runs, treks] = await Promise.all([repo.list(HALF.table, { limit: 1 }), repo.list(EBC.table, { limit: 1 })]);
  return { halfExists: runs.length > 0, ebcExists: treks.length > 0 };
}

/**
 * Training that was mostly followed carries on from where it is; otherwise the new plan starts from tomorrow,
 * so nobody is handed week 12 after three months off.
 */
function planStart(past, isDone, nextDay) {
  const training = past.filter((s) => !NOT_TRAINING.includes(s.kind));
  if (!training.length) return nextDay;
  const first = past.reduce((min, s) => (s.date < min ? s.date : min), nextDay);
  const keptUp = training.filter(isDone).length / training.length >= KEPT_UP_SHARE;
  return keptUp && diffDays(first, nextDay) >= 14 ? first : nextDay;
}

const same = (a, b) => (a !== null && typeof a === 'object' ? JSON.stringify(a) === JSON.stringify(b) : (a ?? null) === (b ?? null));

/**
 * Store one plan. A session's id comes from its plan and day, so two devices creating the same plan offline
 * end up with one copy of it.
 */
async function storePlan(repo, spec, parent, { existing, fresh, isLocked, replaceFuture, todayIso }) {
  const kept = replaceFuture ? existing.filter((s) => s.date <= todayIso || isLocked(s)) : [];
  const keptDates = new Set(kept.map((s) => s.date));
  const rows = fresh
    .filter((s) => !keptDates.has(s.date) && (!replaceFuture || s.date > todayIso))
    .map((s) => ({ id: deterministicId(parent.user_id, spec.table, `${parent.id}:${s.date}`), [spec.parent]: parent.id, ...s }));
  const byId = new Map(existing.map((s) => [s.id, s]));
  const wanted = new Set(rows.map((r) => r.id));
  const changed = rows.filter((r) => !byId.has(r.id) || Object.entries(r).some(([k, v]) => !same(v, byId.get(r.id)[k])));
  // deleted_at: null brings back a day that an earlier regeneration removed.
  if (changed.length) await repo.saveMany(spec.table, changed.map((r) => ({ ...r, deleted_at: null })));
  const stale = existing.filter((s) => !kept.includes(s) && !wanted.has(s.id)).map((s) => s.id);
  if (stale.length) await repo.removeMany(spec.table, stale);
  return { created: rows.length, removed: stale.length };
}

const skipped = (reason) => ({ created: 0, removed: 0, skipped: true, reason, mode: null });

/** Weekly volume and longest run to build from: the settings, or recent training when it is higher. */
async function runningBase(repo, settings, todayIso) {
  const range = { from: addDays(todayIso, -27), to: todayIso };
  const recent = allRuns({ runs: await repo.list('runs', range), workouts: await repo.list('workouts', range) });
  const km = recent.map((r) => Number(r.distance_km) || 0);
  return {
    baseWeeklyKm: Math.max(Number(settings?.base_weekly_km) || 0, km.reduce((sum, n) => sum + n, 0) / 4),
    longRunKm: Math.max(Number(settings?.long_run_km) || 0, ...km),
  };
}

async function buildHalf(repo, { state, startDate, replaceFuture, todayIso }) {
  const race = await repo.first('races', { kind: 'half' });
  if (!race) return skipped('missing');
  const existing = await repo.list(HALF.table, { where: { race_id: race.id } });
  if (existing.length && !replaceFuture) return skipped('exists');
  if (!isUnlocked(HALF.goal, state)) return skipped('sealed');
  const runs = allRuns({ runs: await repo.list('runs'), workouts: await repo.list('workouts') });
  const recorded = matchRuns(existing, runs);
  const linked = new Set(runs.map((r) => r.plan_session_id).filter(Boolean));
  const isLocked = (s) => Boolean(s.completed_run_id) || linked.has(s.id);
  const start = existing.length ? planStart(existing.filter((s) => s.date <= todayIso), (s) => isLocked(s) || recorded.has(s.id), addDays(todayIso, 1)) : startDate;
  const plan = generateHalfPlan({
    raceDate: race.race_date, startDate: start, units: state.settings?.units, goalTimeS: race.goal_time_s,
    ...await runningBase(repo, state.settings, todayIso),
  });
  const fresh = plan.sessions.map((s) => ({
    date: s.date, week_no: s.weekNo, kind: s.kind, target_km: s.targetKm, target_pace_s_per_km: s.targetPaceSPerKm, description: s.description,
  }));
  const stored = await storePlan(repo, HALF, race, { existing, fresh, isLocked, replaceFuture: replaceFuture && existing.length > 0, todayIso });
  return { ...stored, skipped: false, mode: plan.mode };
}

async function buildEbc(repo, { state, startDate, replaceFuture, todayIso }) {
  const trek = await repo.first('treks', {});
  if (!trek) return skipped('missing');
  const existing = await repo.list(EBC.table, { where: { trek_id: trek.id } });
  if (existing.length && !replaceFuture) return skipped('exists');
  if (!isUnlocked(EBC.goal, state)) return skipped('sealed');
  const isLocked = (s) => Boolean(s.completed);
  const past = existing.filter((s) => s.date <= todayIso);
  const recorded = matchTrek(past, await repo.list('workouts'));
  const start = existing.length ? planStart(past, (s) => isLocked(s) || recorded.has(s.id), addDays(todayIso, 1)) : startDate;
  // Read back from storage: it includes the half plan made a moment ago, or the one already there.
  const halfSessions = (await repo.list(HALF.table)).map(({ date, kind }) => ({ date, kind }));
  const plan = generateEbcPlan({ trekStart: trekStartOf(trek), startDate: start, halfSessions });
  // Week 1 is the week training first began, also when the generator starts again from tomorrow.
  const firstDay = past.reduce((min, s) => (s.date < min ? s.date : min), start);
  const weekOf = (iso) => Math.round(diffDays(startOfWeek(firstDay), startOfWeek(iso)) / 7) + 1;
  const fresh = plan.sessions.map((s) => ({ date: s.date, week_no: weekOf(s.date), kind: s.kind, target: s.target, description: s.description }));
  const stored = await storePlan(repo, EBC, trek, { existing, fresh, isLocked, replaceFuture: replaceFuture && existing.length > 0, todayIso });
  return { ...stored, skipped: false, mode: plan.mode };
}

/** Training starts the day after the offer is confirmed, or today with manual unlock. */
function defaultStart(state, todayIso) {
  const confirmed = state.offer?.confirmed_at;
  const confirmedToday = confirmed && dayIn(state.settings?.timezone, new Date(confirmed)) === todayIso;
  return confirmedToday && !state.settings?.manual_unlock ? addDays(todayIso, 1) : todayIso;
}

let queue = Promise.resolve();

/**
 * Create the plans that do not exist yet, or with `replaceFuture` rebuild them from tomorrow.
 * Rebuilding keeps every session up to today and any later one that is done or has a logged run.
 * The half plan is built first; the Everest plan is fitted around whatever half plan is stored.
 * Rebuilding only the half can therefore leave clashes: check findClashes() and offer `only: 'ebc'`.
 * @param {object} repo
 * @param {{ startDate?: string, only?: 'half'|'ebc', replaceFuture?: boolean }} [options]
 * @returns {Promise<{ half: object|null, ebc: object|null }>} each { created, removed, skipped, reason?, mode };
 *   null for a plan that was not asked for
 */
export function createTrainingPlans(repo, { startDate, only, replaceFuture = false } = {}) {
  const run = async () => {
    const todayIso = repo.today();
    const state = await repo.gateState();
    const wanted = startDate ?? defaultStart(state, todayIso);
    const options = { state, replaceFuture, todayIso, startDate: wanted < todayIso ? todayIso : wanted };
    const half = only === 'ebc' ? null : await buildHalf(repo, options);
    const ebc = only === 'half' ? null : await buildEbc(repo, options);
    return { half, ebc };
  };
  // One at a time, so a double tap finds the first call's sessions instead of racing it.
  const result = queue.then(run);
  queue = result.catch(() => {});
  return result;
}

/** The run that finishes the race: linked to the race session, or run on race day. A recorded one must be long enough. */
export function findRaceRun(race, sessions, runs) {
  const raceSessions = new Set(sessions.filter((s) => s.kind === 'race').map((s) => s.id));
  return runs.find((r) => raceSessions.has(r.plan_session_id)) ?? runs.find((r) => race && r.date === race.race_date && (!r.imported || r.distance_km >= RACE_KM)) ?? null;
}

/**
 * Set the half-marathon goal to done once the race run is logged. Call after any run is saved or removed.
 * @param {{ reopen?: boolean }} [options] reopen: also undo it when the race run is gone
 * @returns {Promise<boolean>} true when this call completed the goal
 */
export async function settleRaceGoal(repo, { reopen = false } = {}) {
  const [race, sessions, logged, workouts, goal, state] = await Promise.all([
    repo.first('races', { kind: 'half' }), repo.list(HALF.table, { where: { kind: 'race' } }), repo.list('runs'), repo.list('workouts'),
    repo.first('goals', { key: HALF.goal }), repo.gateState(),
  ]);
  if (!goal) return false;
  // While the goal is sealed, an import does not finish it.
  const runs = isUnlocked(HALF.goal, state) ? allRuns({ runs: logged, workouts }) : logged;
  const finished = Boolean(findRaceRun(race, sessions, runs));
  if (finished && goal.status !== 'done') {
    await repo.save('goals', { id: goal.id, status: 'done' });
    return true;
  }
  if (!finished && reopen && goal.status === 'done') {
    await repo.save('goals', { id: goal.id, status: isUnlocked(HALF.goal, state) ? 'active' : 'sealed' });
  }
  return false;
}
