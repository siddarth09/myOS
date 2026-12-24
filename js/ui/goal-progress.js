/** Loads the rows each goal needs, hands them to core/progress.js, and keeps goals.progress_pct equal to the result. */
import {
  bikeProgress, careerProgress, ebcProgress, fitnessMindProgress, halfProgress, lifeAdminProgress,
} from '../core/progress.js';
import { allRuns, withRecordedRuns, withRecordedTrek } from '../core/training-match.js';
import { addDays, rangeDays } from '../util/dates.js';
import { accountStart, habitTally } from './day-score.js';
import { savedAmount } from './savings.js';

const windowFrom = (iso) => addDays(iso, -27);

const LOADERS = {
  async career(repo, state) {
    return careerProgress({ applications: await repo.list('applications'), gateOffer: state.offer });
  },
  async bike(repo) {
    const [bikes, purchases, { saved, target }] = await Promise.all([
      repo.list('bikes'), repo.list('bike_purchase'), savedAmount(repo, 'bike')]);
    return bikeProgress({ bikes, savedAmount: saved, targetAmount: target, purchased: purchases.length > 0 });
  },
  async half_marathon(repo, state, todayIso) {
    const [planned, logged, workouts] = await Promise.all([repo.list('run_plan_sessions'), repo.list('runs'), repo.list('workouts')]);
    const runs = allRuns({ runs: logged, workouts });
    const sessions = withRecordedRuns(planned, runs);
    const raceDone = sessions.some((s) => s.kind === 'race' && s.completed_run_id) || runs.some((r) => r.kind === 'race' && r.distance_km >= 21);
    return halfProgress({ sessions, todayIso, raceDone });
  },
  async ebc(repo) {
    const [planned, workouts, checklist, { saved, target }] = await Promise.all([
      repo.list('trek_plan_sessions'), repo.list('workouts'), repo.list('checklist_items'), savedAmount(repo, 'ebc')]);
    return ebcProgress({ sessions: withRecordedTrek(planned, workouts), checklist, savedAmount: saved, targetAmount: target });
  },
  async fitness_mind(repo, state, todayIso) {
    const range = { from: windowFrom(todayIso), to: todayIso };
    const [workouts, runs, meditations] = await Promise.all([
      repo.list('workouts', range), repo.list('runs', range), repo.list('meditation_sessions', range)]);
    return fitnessMindProgress({ workouts: [...workouts, ...runs], meditations, todayIso }); // a run is a workout too
  },
  async life_admin(repo, state, todayIso) {
    const range = { from: windowFrom(todayIso), to: todayIso };
    const [transactions, meals, habits, checks] = await Promise.all([
      repo.list('transactions', range), repo.list('meals', range), repo.list('habits'), repo.list('habit_checks', range)]);
    const protein = new Map();
    for (const m of meals) protein.set(m.date, (protein.get(m.date) ?? 0) + (Number(m.protein_g) || 0));
    const target = Number(state.settings?.protein_target_g) || 0;
    const start = accountStart(state) ?? range.from;
    const habitDays = rangeDays(start > range.from ? start : range.from, todayIso).map((date) => {
      const { scheduled, done } = habitTally(habits, checks, date, state);
      return { date, fraction: scheduled ? done / scheduled : 0 };
    });
    return lifeAdminProgress({
      expenseDays: transactions.filter((t) => t.kind === 'expense').map((t) => t.date),
      proteinHitDays: target > 0 ? [...protein].filter(([, grams]) => grams >= target).map(([date]) => date) : [],
      habitDays, todayIso,
    });
  },
};

async function progressFor(repo, key, state) {
  if (state.goals.find((g) => g.key === key)?.status === 'done') return 100;
  return LOADERS[key] ? LOADERS[key](repo, state, repo.today()) : 0;
}

const SAVE_AFTER_MS = 1200; // past the ring animation, and one save for a burst of changes
const stale = new Set();
let timer = null;

const goalToSave = (state, key, value) => state.goals.find((g) => g.key === key && g.status === 'active' && Number(g.progress_pct) !== value);

/**
 * Save the progress of the goals whose stored number was out of date. It is computed again here, so what is
 * saved is never older than the rows, and a goal that already agrees is not written: the redraw that follows
 * a save finds nothing to save.
 */
async function saveProgress(repo) {
  const keys = [...stale];
  stale.clear();
  try {
    if (!await repo.isLoaded()) return; // rows are still downloading; the next look computes it again
    const state = await repo.gateState();
    for (const key of keys) {
      const value = await progressFor(repo, key, state);
      const goal = goalToSave(state, key, value);
      if (goal) await repo.save('goals', { id: goal.id, progress_pct: value });
    }
  } catch (err) {
    if (!/sign in/i.test(err?.message ?? '')) console.error('Goal progress was not saved', err);
  }
}

function keep(repo, state, key, value) {
  if (!goalToSave(state, key, value)) return value;
  stale.add(key);
  clearTimeout(timer);
  timer = setTimeout(saveProgress, SAVE_AFTER_MS, repo);
  return value;
}

/** @param {object} repo @param {string} goalKey @returns {Promise<number>} 0 to 100 */
export async function goalProgress(repo, goalKey) {
  const state = await repo.gateState();
  return keep(repo, state, goalKey, await progressFor(repo, goalKey, state));
}

/** @returns {Promise<Record<string, number>>} progress of every goal by key */
export async function allGoalProgress(repo) {
  const state = await repo.gateState();
  return Object.fromEntries(await Promise.all(Object.keys(LOADERS).map(async (key) => [key, keep(repo, state, key, await progressFor(repo, key, state))])));
}
