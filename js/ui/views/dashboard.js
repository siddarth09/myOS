/** Today: the goal instrument, the score, and what to do next (CLAUDE.md §7.1). */
import { h } from '../dom.js';
import { lineChart, openQuickLog, panel, ringCluster } from '../components/index.js';
import { isUnlocked } from '../../core/gate.js';
import { addDays, diffDays, endOfWeek, formatDay, isSunday, startOfWeek } from '../../util/dates.js';
import { trekStartOf } from '../training-plans.js';
import { GOAL_ROUTES } from '../routes.js';
import { nextCareerAction, weekCounts } from '../applications.js';
import { accountStart, computeDayScore, SCORE_SOURCES, trainingOn } from '../day-score.js';
import { readSeals, writeSeals } from '../seen-seals.js';
import { allGoalProgress } from '../goal-progress.js';
import { habitRecord } from './habits-stats.js';
import { careerPanel, habitsPanel, reviewBanner, streaksPanel, trainingPanel } from './dashboard-parts.js';
import { biggestGain, openBreakdown } from './dashboard-score.js';
import { live } from '../live.js';
import { dailyMeals } from '../daily-meals.js';
import { plural } from '../../util/format.js';

const TABLES = [...SCORE_SOURCES, 'companies', 'treks', 'bikes', 'bike_purchase', 'checklist_items', 'savings_goals', 'savings_contributions', 'transactions', 'daily_scores', 'weekly_reviews', 'quick_meals'];
const HISTORY_DAYS = 14;

async function load(repo) {
  const today = repo.today();
  const lastWeek = addDays(startOfWeek(today), -7);
  const state = await repo.gateState();
  const [score, progress, action, week, habits, checks, training, history, reviews, trek] = await Promise.all([
    computeDayScore(repo, today), allGoalProgress(repo), nextCareerAction(repo, today), weekCounts(repo, today),
    repo.list('habits', { orderBy: 'sort' }), repo.list('habit_checks'), trainingOn(repo, today, state),
    repo.list('daily_scores', { from: addDays(today, 1 - HISTORY_DAYS), to: addDays(today, -1), orderBy: 'date' }), repo.list('weekly_reviews'), repo.first('treks'),
  ]);
  const [quick, meals] = await Promise.all([repo.list('quick_meals', { orderBy: 'name' }), repo.list('meals', { from: today, to: today })]);
  const last = reviews.find((r) => r.week_start === lastWeek);
  const thisWeek = reviews.find((r) => r.week_start === startOfWeek(today));
  let review = null;
  if (isSunday(today)) review = thisWeek?.completed_at ? null : { kind: 'due', week: startOfWeek(today) };
  else if (!last?.completed_at && accountStart(state) <= endOfWeek(lastWeek)) review = { kind: 'open', week: lastWeek };
  return { quick, meals, today, state, score, progress, action, week, habits, checks, training, history, review, note: last?.next_week, trekStart: trek && trekStartOf(trek) };
}

/** Habits on show today, with their streaks. */
function visibleHabits({ habits, checks, state, today }) {
  const active = habits.filter((x) => x.active);
  const visible = active.filter((x) => state.open || !x.gated_by_offer);
  return {
    hidden: active.length - visible.length,
    records: visible.map((x) => habitRecord(x, checks.filter((c) => c.habit_id === x.id), today, state.settings?.timezone)),
  };
}

/** One plain sentence about where things stand. */
function standing({ state, today }, records) {
  const sealed = state.goals.filter((g) => !isUnlocked(g.key, state)).length;
  const left = records.filter((r) => r.isScheduled(today) && r.countOn(today) < r.target).length;
  const now = left ? `${plural(left, 'habit')} left today.` : records.length ? 'Every habit is done today.' : '';
  return `${now} ${sealed ? `${plural(sealed, 'goal')} ${sealed === 1 ? 'opens' : 'open'} with your offer.` : ''}`.trim();
}

/** @param {HTMLElement} root @param {{repo: object, navigate: Function}} ctx */
export async function render(root, { repo, navigate }) {
  let data = null;
  let cluster = null;
  let readouts = null;
  let opening = false;

  const order = Object.keys(GOAL_ROUTES);
  const noteFor = (goal, value, today) => {
    if (goal.key === 'career' && !value) return 'Your first application takes this to 10%.';
    // The Everest goal runs to the end of its window; what counts down is the start, as on its own page.
    const until = (goal.key === 'ebc' && data.trekStart) || goal.target_date;
    const days = until && value < 100 ? diffDays(today, until) : 0;
    return days > 0 ? `${plural(days, 'day')} to go` : null;
  };
  const goalItems = ({ state, progress, today }, keepSealed = []) => state.goals.toSorted((a, b) => order.indexOf(a.key) - order.indexOf(b.key)).map((g) => ({
    key: g.key, title: g.title, value: progress[g.key], sealed: !isUnlocked(g.key, state) || keepSealed.includes(g.key), note: noteFor(g, progress[g.key], today),
  }));
  const breakdown = () => openBreakdown(data.score, { sealed: data.state.goals.some((g) => !isUnlocked(g.key, data.state)), hired: Boolean(data.state.offer), navigate });

  /** The dial outlives redraws, so its gauges are not rebuilt while they animate. */
  function instrument() {
    const sealedNow = data.state.goals.filter((g) => !isUnlocked(g.key, data.state)).map((g) => g.key);
    const opened = readSeals(data.state).filter((key) => !sealedNow.includes(key));
    const next = { goals: goalItems(data), score: data.score.score };
    if (!cluster) {
      cluster = ringCluster({ ...next, goals: goalItems(data, opened), onScore: breakdown, animate: !opened.length });
      readouts = h('section', { class: 'dash-readouts', 'aria-label': 'Goal progress' }, cluster.querySelector('.cluster-readouts'));
    } else if (!opening && !opened.length) cluster.update(next);
    if (opened.length && !opening) {
      opening = true;
      requestAnimationFrame(async () => {
        if (!cluster.isConnected) { opening = false; return; }
        await cluster.unlock({ ...next, message: `${data.state.offer ? 'Offer confirmed. ' : ''}${plural(opened.length, 'goal')} unlocked.` });
        opening = false;
        if (!cluster.isConnected) return; // left the page: play it again next time
        writeSeals(data.state, sealedNow);
        cluster.update({ goals: goalItems(data), score: data.score.score });
      });
    } else if (!opened.length) writeSeals(data.state, sealedNow);
  }

  function draw(next) {
    data = next;
    const { today, state, score, training, history, review, note, action, week } = data;
    const { records, hidden } = visibleHabits(data);
    instrument();
    const career = careerPanel({ repo, action, week, hired: Boolean(state.offer), navigate });
    const gain = biggestGain(score.breakdown);
    return [
      h('header', { class: 'dash-head' }, h('h1', { tabindex: '-1' }, formatDay(today, { weekday: 'long', month: 'long', day: 'numeric' })), h('p', { class: 'muted' }, standing(data, records))),
      reviewBanner({ ...review, note, navigate }),
      h('div', { class: 'dash' },
        h('div', { class: 'dash-dial' }, cluster, h('p', { class: 'dash-gain muted small' }, gain ?? 'Full marks. Nothing left to add today.', ' ', h('button', { type: 'button', class: 'text-button', on: { click: breakdown } }, 'See the breakdown'))),
        h('div', { class: 'dash-now stack' },
          dailyMeals({ repo, quick: data.quick, meals: data.meals, day: today }),
          training.active && trainingPanel({ training, units: state.settings?.units, openLog: openQuickLog, navigate }),
          !state.offer && career,
          habitsPanel({ repo, records, today, hidden, navigate }),
          state.offer && career,
          records.length > 0 && streaksPanel({ records, today, navigate })),
        readouts,
        history.length >= 2 && h('div', { class: 'dash-history' }, scoreHistory(history, today, score.score))),
    ];
  }

  function scoreHistory(rows, today, now) {
    const byDate = new Map(rows.map((r) => [r.date, Number(r.score)]));
    const days = Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(today, i + 1 - HISTORY_DAYS)).filter((d) => d >= rows[0].date);
    return panel({ title: 'Daily score', class: 'panel--flat' }, lineChart({
      labels: days.map((d) => formatDay(d, { month: 'short', day: 'numeric' })), height: 170, label: 'Daily score, last two weeks', fromZero: true,
      series: [{ name: 'Score', values: days.map((d) => (d === today ? now : byDate.get(d) ?? null)), color: 'cyan' }], target: { value: 100, label: 'Full marks' },
    }));
  }

  const view = await live(root, repo, { tables: TABLES, styles: ['habits', 'dashboard'], load: () => load(repo), draw });
  return view.stop;
}
