/** What a week looked like, from the logs. No DOM. */
import { isUnlocked } from '../../core/gate.js';
import { allRuns } from '../../core/training-match.js';
import { addDays, endOfWeek, isSunday, rangeDays, startOfWeek } from '../../util/dates.js';
import { accountStart, habitDone, habitsOn, sessionDone } from '../day-score.js';

const add = (rows, column) => rows.reduce((sum, r) => sum + (Number(r[column]) || 0), 0);
const days = (rows) => new Set(rows.map((r) => r.date)).size;

/** Monday of the first week this account can review. */
export const firstWeek = (state, todayIso) => startOfWeek(accountStart(state) ?? todayIso);

/**
 * The week to open without being asked: this week on a Sunday; otherwise last week while it is
 * unreviewed, then the week in progress.
 */
export function defaultWeek(reviews, first, todayIso) {
  const current = startOfWeek(todayIso);
  if (isSunday(todayIso)) return current;
  const last = addDays(current, -7);
  return last >= first && !reviews.some((r) => r.week_start === last && r.completed_at) ? last : current;
}

/** A week can be reviewed from its Sunday on, and for good after that. */
export const canReview = (week, todayIso) => endOfWeek(week) <= todayIso;

/** @returns {Promise<object>} totals for one week; `through` is its last day that has happened */
export async function weekStats(repo, week, state) {
  const today = repo.today();
  const sunday = endOfWeek(week);
  const through = sunday < today ? sunday : today;
  const start = accountStart(state) ?? week;
  const live = rangeDays(week, through).filter((d) => d >= start);
  const range = { from: week, to: through };
  const [scores, habits, checks, applications, outreach, runs, workouts, runPlan, trekPlan, meditations, meals, transactions, sleep] = await Promise.all([
    repo.list('daily_scores', range), repo.list('habits', { orderBy: 'sort' }), repo.list('habit_checks', range),
    repo.list('applications', { ...range, dateField: 'applied_on' }), repo.list('outreach', { ...range, dateField: 'sent_on' }),
    ...['runs', 'workouts', 'run_plan_sessions', 'trek_plan_sessions', 'meditation_sessions', 'meals', 'transactions', 'sleep_logs'].map((t) => repo.list(t, range)),
  ]);

  const perHabit = new Map();
  for (const iso of live) {
    const byHabit = new Map(checks.filter((c) => c.date === iso && c.count > 0).map((c) => [c.habit_id, c]));
    for (const habit of habitsOn(habits, iso, state, new Set(byHabit.keys()))) {
      const row = perHabit.get(habit.id) ?? { name: habit.name, due: 0, done: 0 };
      row.due++;
      if (habitDone(habit, byHabit.get(habit.id))) row.done++;
      perHabit.set(habit.id, row);
    }
  }

  const on = (rows, date) => rows.filter((r) => r.date === date);
  const planned = [
    ...(isUnlocked('half_marathon', state) ? runPlan.map((s) => ['half', s]) : []),
    ...(isUnlocked('ebc', state) ? trekPlan.map((s) => ['ebc', s]) : []),
  ].filter(([, s]) => s.kind !== 'rest');
  const protein = new Map();
  for (const m of meals) protein.set(m.date, (protein.get(m.date) ?? 0) + (Number(m.protein_g) || 0));
  const byDate = new Map(scores.map((s) => [s.date, Number(s.score)]));
  const settings = state.settings ?? {};

  return {
    week, through, dayCount: live.length,
    scores: rangeDays(week, sunday).map((iso) => ({ iso, score: byDate.get(iso) ?? null })),
    habits: [...perHabit.values()],
    applications: applications.length, applicationTarget: settings.weekly_app_target ?? 0,
    outreach: outreach.length, outreachTarget: settings.weekly_outreach_target ?? 0,
    training: isUnlocked('half_marathon', state) || isUnlocked('ebc', state) || isUnlocked('fitness_mind', state) ? {
      planned: planned.length,
      done: planned.filter(([plan, s]) => sessionDone(plan, s, { runs: on(runs, s.date), workouts: on(workouts, s.date) })).length,
      km: add(allRuns({ runs, workouts }), 'distance_km'), workouts: workouts.length,
    } : null,
    mind: isUnlocked('fitness_mind', state) ? {
      minutes: add(meditations, 'minutes'), days: days(meditations), sleep: sleep.length ? add(sleep, 'hours') / sleep.length : null,
    } : null,
    admin: isUnlocked('life_admin', state) ? {
      proteinDays: [...protein.values()].filter((g) => g >= settings.protein_target_g).length, proteinTarget: settings.protein_target_g,
      spent: add(transactions.filter((t) => t.kind === 'expense'), 'amount'), expenseDays: days(transactions.filter((t) => t.kind === 'expense')),
    } : null,
  };
}

/** Facts worth noticing, in words: the best and weakest day, and habits that held or slipped. */
export function notices({ scores, habits, dayCount }, dayLabel) {
  const known = scores.filter((s) => s.score !== null);
  const out = [];
  if (known.length >= 2) {
    const best = known.reduce((a, b) => (b.score > a.score ? b : a));
    const low = known.reduce((a, b) => (b.score < a.score ? b : a));
    if (best.score !== low.score) out.push(`${dayLabel(best.iso)} was your best day at ${best.score}. ${dayLabel(low.iso)} was the lowest at ${low.score}.`);
  }
  if (dayCount >= 3) {
    const held = habits.filter((x) => x.done === x.due);
    const slipped = habits.filter((x) => x.done / x.due < 0.5).sort((a, b) => a.done / a.due - b.done / b.due);
    if (held.length) out.push(`Done every time: ${held.map((x) => x.name).join(', ')}.`);
    if (slipped.length) out.push(`Slipped most: ${slipped[0].name}, ${slipped[0].done} of ${slipped[0].due}.`);
  }
  return out;
}
