/** Builds the input for core/score.js from stored rows, and keeps daily_scores up to date. */
import { dailyScore } from '../core/score.js';
import { allRuns, matchRuns, matchTrek } from '../core/training-match.js';
import { isHabitScheduled } from '../core/streaks.js';
import { addDays, diffDays, endOfWeek, rangeDays, startOfWeek, today as dayIn } from '../util/dates.js';

/** Tables whose rows feed the score. daily_scores is left out on purpose: saving a score must not trigger another one. */
export const SCORE_SOURCES = [
  'settings', 'goals', 'offers', 'habits', 'habit_checks', 'applications', 'outreach', 'run_plan_sessions', 'trek_plan_sessions',
  'runs', 'workouts', 'meditation_sessions', 'meals', 'water_logs',
];

const total = (rows, column) => rows.reduce((sum, r) => sum + (Number(r[column]) || 0), 0);

/** The day a timestamp falls on for Sid. Seeded rows are stamped at UTC midnight of the day they belong to. */
function localDay(stamp, timezone) {
  if (!stamp) return null;
  if (/T00:00:00(\.0+)?(Z|\+00:00)$/.test(stamp)) return stamp.slice(0, 10);
  return dayIn(timezone, new Date(stamp));
}

/** First day this account can be scored on. */
export const accountStart = (state) => localDay(state.settings?.created_at, state.settings?.timezone);

/**
 * Was the gate open on that day? Looks at dates, so confirming (or revoking) an offer today
 * leaves the scores of earlier days as they were.
 */
function gateWasOpen(iso, { offers, goals, settings }) {
  const day = (stamp) => localDay(stamp, settings?.timezone);
  if (offers.some((o) => o.confirmed_at && day(o.confirmed_at) <= iso && (!o.revoked_at || day(o.revoked_at) > iso))) return true;
  if (!settings?.manual_unlock) return false;
  const unlocked = goals.filter((g) => g.gated_by_offer && g.unlocked_at).map((g) => day(g.unlocked_at)).sort();
  return !unlocked.length || unlocked[0] <= iso;
}

/** Was a goal running on that day: open by then, and not finished or paused. */
function wasActive(goalKey, iso, state) {
  const goal = state.goals.find((g) => g.key === goalKey);
  if (!goal || ['done', 'paused'].includes(goal.status)) return false;
  return !goal.gated_by_offer || gateWasOpen(iso, state);
}

/**
 * Habits that belong to a day: active, scheduled, already created, and not sealed.
 * @param {object[]} habits @param {string} iso @param {object} state from repo.gateState()
 * @param {Set<string>} [checkedIds] habits checked that day; these count even if the habit was created later
 */
export function habitsOn(habits, iso, state, checkedIds = new Set()) {
  const open = gateWasOpen(iso, state);
  return habits
    .filter((x) => x.active && isHabitScheduled(x, iso) && (!x.gated_by_offer || open)
      && (checkedIds.has(x.id) || (localDay(x.created_at, state.settings?.timezone) ?? iso) <= iso))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
}

/** A habit counts once its daily target is reached. */
export const habitDone = (habit, check) => Boolean(check) && Number(check.count) >= (habit.target_per_day ?? 1);

/** Share of a day's habits done. @returns {{scheduled:number, done:number}} */
export function habitTally(habits, checks, iso, state) {
  const byHabit = new Map(checks.filter((c) => c.date === iso && c.count > 0).map((c) => [c.habit_id, c]));
  const due = habitsOn(habits, iso, state, new Set(byHabit.keys()));
  return { scheduled: due.length, done: due.filter((x) => habitDone(x, byHabit.get(x.id))).length };
}

/** An imported walk shorter than this is not a training session. */
const MIN_CROSS_MIN = 20;

/**
 * Has a planned session been done? By its own completion mark, by a matching log on that day, or by an imported
 * activity long enough for it (core/training-match.js).
 * @param {'half'|'ebc'} plan
 */
export function sessionDone(plan, session, { runs, workouts }) {
  if (session.completed || session.completed_run_id) return true;
  if (runs.some((r) => r.plan_session_id === session.id)) return true;
  if (session.kind === 'cross') return workouts.some((w) => w.kind !== 'gym' && (!w.source || w.duration_min >= MIN_CROSS_MIN)) || runs.length > 0;
  const kinds = workouts.filter((w) => !w.source).map((w) => w.kind);
  if (plan === 'half') return runs.length > 0 || kinds.includes('run') || matchRuns([session], allRuns({ runs, workouts })).size > 0;
  if (matchTrek([session], workouts).size) return true;
  if (session.kind === 'strength') return kinds.includes('gym');
  if (session.kind === 'cardio_base') return runs.length > 0 || kinds.some((k) => ['run', 'walk', 'hike', 'other'].includes(k));
  return kinds.includes('hike');
}

/** Training rows for one day. Sessions are left out for a goal that was not running. */
export async function trainingOn(repo, iso, state) {
  const day = { from: iso, to: iso };
  const [run, trek, runs, workouts] = await Promise.all(
    ['run_plan_sessions', 'trek_plan_sessions', 'runs', 'workouts'].map((t) => repo.list(t, day)));
  const planned = [
    ...(wasActive('half_marathon', iso, state) ? run.map((session) => ({ plan: 'half', session })) : []),
    ...(wasActive('ebc', iso, state) ? trek.map((session) => ({ plan: 'ebc', session })) : []),
  ].map((p) => ({ ...p, done: sessionDone(p.plan, p.session, { runs, workouts }) }));
  return {
    active: ['half_marathon', 'ebc', 'fitness_mind'].some((key) => wasActive(key, iso, state)),
    planned, runs, workouts,
  };
}

function trainingInput({ active, planned, runs, workouts }) {
  const work = planned.filter((p) => p.session.kind !== 'rest');
  if (work.length) return { active, planned: work[0].session.kind, done: work.every((p) => p.done) };
  return { active, planned: planned.length ? 'rest' : null, done: runs.length + workouts.length > 0 };
}

/**
 * @param {object} repo @param {string} iso
 * @returns {Promise<{score:number, breakdown:object}>}
 */
export async function computeDayScore(repo, iso) {
  const state = await repo.gateState();
  const monday = startOfWeek(iso);
  const day = { from: iso, to: iso };
  const [habits, checks, training, applications, outreach, meditations, meals, water] = await Promise.all([
    repo.list('habits'), repo.list('habit_checks', day), trainingOn(repo, iso, state),
    repo.list('applications', { from: monday, to: iso, dateField: 'applied_on' }),
    repo.list('outreach', { from: monday, to: iso, dateField: 'sent_on' }),
    repo.list('meditation_sessions', day), repo.list('meals', day), repo.list('water_logs', day),
  ]);
  const settings = state.settings ?? {};
  // Once an offer is confirmed the search is over; missing application targets would only drag the score down.
  const hired = state.offer && localDay(state.offer.confirmed_at, settings.timezone) <= iso;
  return dailyScore({
    habits: habitTally(habits, checks, iso, state),
    training: trainingInput(training),
    career: {
      active: wasActive('career', iso, state) && !hired,
      appsThisWeek: applications.length,
      outreachThisWeek: outreach.length,
      weeklyAppTarget: settings.weekly_app_target,
      weeklyOutreachTarget: settings.weekly_outreach_target,
      daysElapsed: diffDays(monday, iso) + 1,
    },
    mind: {
      active: wasActive('fitness_mind', iso, state),
      morning: meditations.some((m) => m.kind === 'morning_meditation'),
      evening: meditations.some((m) => m.kind === 'evening_cleaning'),
    },
    nutrition: {
      active: wasActive('life_admin', iso, state),
      proteinG: total(meals, 'protein_g'),
      proteinTarget: settings.protein_target_g,
      waterMl: total(water, 'ml'),
      waterTarget: settings.water_target_ml,
    },
  });
}

/** Key order changes when jsonb comes back from Postgres, so compare values, not text. */
const sameBreakdown = (a, b) => Object.keys(b).every((key) => ['weight', 'fraction', 'active', 'points']
  .every((col) => a?.[key]?.[col] === b[key][col] || Math.abs(Number(a?.[key]?.[col]) - Number(b[key][col])) < 1e-6));

/**
 * Compute a day's score and save it when it differs from the stored one.
 * Days before the account existed, and days to come, are computed but never saved.
 */
export async function refreshDailyScore(repo, iso) {
  const [result, [stored], settings] = await Promise.all([
    computeDayScore(repo, iso), repo.list('daily_scores', { from: iso, to: iso }), repo.settings()]);
  const start = accountStart({ settings });
  if (!start || iso < start || iso > repo.today()) return result;
  if (stored && Number(stored.score) === result.score && sameBreakdown(stored.breakdown, result.breakdown)) return result;
  await repo.upsertByDate('daily_scores', { date: iso, score: result.score, breakdown: result.breakdown });
  return result;
}

/** Days since last Monday week on which the app was never opened still count towards their week. */
async function fillGaps(repo, todayIso) {
  const start = accountStart({ settings: await repo.settings() });
  if (!start) return;
  const from = addDays(startOfWeek(todayIso), -7);
  const known = new Set((await repo.list('daily_scores', { from, to: todayIso })).map((s) => s.date));
  for (const iso of rangeDays(start > from ? start : from, addDays(todayIso, -2))) {
    if (!known.has(iso)) await refreshDailyScore(repo, iso);
  }
}

let keeper = null;

/**
 * Keep saved scores current while the app is open: today, yesterday, and any earlier day something is logged for
 * or changed on. main.js runs it from sign-in to sign-out.
 * Changes are gathered for a moment so ticking off five habits saves one score, not five.
 * @returns {() => void} stop
 */
export function startScoreKeeper(repo) {
  keeper?.();
  let timer = null;
  let running = null;
  let again = false;
  let filledOn = null;
  let stopped = false;
  const earlier = new Set();
  const run = async () => {
    clearTimeout(timer);
    timer = null;
    if (stopped) return;
    if (running) { again = true; return; }
    running = (async () => {
      try {
        if (!await repo.isLoaded()) { again = true; return; } // a reset is still downloading
        const iso = repo.today();
        if (filledOn !== iso) { await fillGaps(repo, iso); filledOn = iso; }
        for (const day of [...earlier].sort()) {
          earlier.delete(day);
          if (day < addDays(iso, -1)) await refreshDailyScore(repo, day);
        }
        await refreshDailyScore(repo, addDays(iso, -1));
        await refreshDailyScore(repo, iso);
      } catch (err) {
        // Signed out in the middle: the next sign-in starts over.
        if (!/sign in/i.test(err?.message ?? '')) console.error('The daily score did not update', err);
      }
    })();
    await running;
    running = null;
    if (again) { again = false; schedule(); }
  };
  const schedule = (delay = 1200) => { clearTimeout(timer); if (!stopped) timer = setTimeout(run, delay); };
  const off = repo.subscribe(SCORE_SOURCES, () => schedule());
  const offLogged = repo.onLogged((table, days) => {
    if (!SCORE_SOURCES.includes(table)) return;
    for (const day of days) {
      // Applications and messages count towards every later day of their week.
      const last = ['applications', 'outreach'].includes(table) ? endOfWeek(day) : day;
      for (const iso of rangeDays(day, last)) earlier.add(iso);
    }
  });
  const onVisible = () => {
    if (document.visibilityState === 'visible') schedule(); // the day may have changed
    else if (timer) run();
  };
  document.addEventListener('visibilitychange', onVisible);
  schedule(300);
  keeper = () => {
    stopped = true;
    keeper = null;
    clearTimeout(timer);
    off();
    offLogged();
    document.removeEventListener('visibilitychange', onVisible);
  };
  return keeper;
}
