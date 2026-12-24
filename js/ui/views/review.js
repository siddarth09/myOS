/** Weekly review: the automatic score, the week in numbers, then wins, misses and next week (CLAUDE.md §7.11). */
import { h } from '../dom.js';
import { badge, barChart, button, confirmDialog, icon, lineChart, moduleHeader, panel, progressBar, stat, toast } from '../components/index.js';
import { weeklyScore } from '../../core/score.js';
import { addDays, endOfWeek, formatDay, isValidIso, rangeDays, startOfWeek } from '../../util/dates.js';
import { formatDistance, formatMoney, formatNumber } from '../../util/format.js';
import { accountStart, refreshDailyScore, SCORE_SOURCES, startScoreKeeper } from '../day-score.js';
import { attempt, plural } from './habits-kit.js';
import { live } from './dashboard-live.js';
import { reviewForm } from './review-form.js';
import { canReview, defaultWeek, firstWeek, notices, weekStats } from './review-stats.js';

const TABLES = [...SCORE_SOURCES, 'daily_scores', 'weekly_reviews', 'transactions', 'sleep_logs'];

const short = (iso) => formatDay(iso, { month: 'short', day: 'numeric' });
/** 'Dec 21 – 27' */
export function weekName(week) {
  const end = endOfWeek(week);
  return `${short(week)} – ${week.slice(0, 7) === end.slice(0, 7) ? Number(end.slice(8)) : short(end)}`;
}
const longDay = (iso) => formatDay(iso, { weekday: 'long' });

/** @param {HTMLElement} root @param {{params: {week?: string}, repo: object, navigate: Function}} ctx */
export async function render(root, { params, repo, navigate }) {
  startScoreKeeper(repo);
  const [state, reviews] = await Promise.all([repo.gateState(), repo.list('weekly_reviews')]);
  const thisWeek = startOfWeek(repo.today());
  const first = [firstWeek(state, repo.today()), ...reviews.map((r) => r.week_start)].sort()[0];
  const asked = isValidIso(params.week) ? startOfWeek(params.week) : null;
  const week = asked && asked >= first && asked <= thisWeek ? asked : defaultWeek(reviews, first, repo.today());
  await fillScores(week);

  const form = reviewForm({ repo, week, onSaved: () => view?.reload() });
  const view = await live(root, repo, { tables: TABLES, styles: ['review'], load, draw });
  return () => { view.stop(); form.leave(); };

  /** Score the days of a recent week again, and any earlier day the app was never opened on. */
  async function fillScores(monday) {
    const today = repo.today();
    const start = accountStart(state) ?? monday;
    const known = new Set((await repo.list('daily_scores', { from: monday, to: endOfWeek(monday) })).map((s) => s.date));
    const recent = monday >= addDays(startOfWeek(today), -7);
    for (const iso of rangeDays(monday, endOfWeek(monday))) {
      if (iso >= start && iso <= today && (recent || !known.has(iso))) await refreshDailyScore(repo, iso);
    }
  }

  async function load() {
    const gate = await repo.gateState();
    const [stats, before, all] = await Promise.all([
      weekStats(repo, week, gate), repo.list('daily_scores', { from: addDays(week, -7), to: addDays(week, -1) }), repo.list('weekly_reviews', { orderBy: 'week_start', desc: true })]);
    const review = all.find((r) => r.week_start === week) ?? null;
    const last = all.find((r) => r.week_start === addDays(week, -7)) ?? null;
    return {
      today: repo.today(), stats, review, last,
      score: weeklyScore(stats.scores.map((s) => s.score), Boolean(review?.completed_at)),
      previous: before.length ? weeklyScore(before.map((s) => Number(s.score)), Boolean(last?.completed_at)) : null,
      past: all.filter((r) => r.week_start !== week && r.completed_at),
      history: all.filter((r) => r.completed_at),
    };
  }

  function draw({ today, stats, review, last, score, previous, past, history }) {
    const open = canReview(week, today);
    const done = Boolean(review?.completed_at);
    const running = endOfWeek(week) >= today;
    form.sync(review, score);
    // A late log can move a finished week's score, so the stored one follows while the week is recent.
    if (done && Number(review.score) !== score && week >= addDays(startOfWeek(today), -7)) {
      queueMicrotask(() => repo.upsertByDate('weekly_reviews', { week_start: week, score }).catch(console.error));
    }
    const compare = previous === null ? null : score === previous ? 'Same as the week before' : `${Math.abs(score - previous)} ${score > previous ? 'above' : 'below'} the week before`;
    return [
      moduleHeader({
        title: 'Weekly review',
        subtitle: done ? 'This week is reviewed. You can still change it.' : open ? 'Look at the numbers first, then write.' : `This week is still running. The review opens on Sunday, ${short(endOfWeek(week))}.`,
      }),
      h('nav', { class: 'week-nav', 'aria-label': 'Week' },
        step('left', 'Previous week', addDays(week, -7), week > first),
        h('h2', null, weekName(week), ' ', done ? badge('Reviewed', 'ok') : running ? badge('In progress', 'cyan') : badge('Not reviewed', 'warn')),
        step('right', 'Next week', addDays(week, 7), week < thisWeek)),
      last?.next_week && h('section', { class: 'last-plan' }, h('h2', null, 'What you planned for this week'), h('p', { class: 'prose' }, last.next_week)),
      h('div', { class: 'grid-12' },
        h('div', { class: 'col-7 stack stack--lg' },
          scorePanel(stats, score, compare, done), h('section', { class: 'stack' }, h('h2', null, 'The week in numbers'), numbers(stats)), habitTable(stats)),
        h('div', { class: 'col-5 stack stack--lg' },
          open ? panel({ title: done ? 'Your review' : 'Write the review' }, form.el, done && removeRow(review)) : waiting(),
          pastPanel(past, history))),
    ];
  }

  function step(name, label, target, enabled) {
    return h('button', { type: 'button', class: 'btn btn--ghost btn--icon', 'aria-label': label, disabled: !enabled, on: { click: () => navigate('review', { week: target }) } }, icon(name));
  }

  function scorePanel(stats, score, compare, done) {
    const facts = notices(stats, longDay);
    return panel({},
      h('div', { class: 'week-score' },
        stat({ label: 'Weekly score', value: stats.dayCount ? String(score) : '–', unit: '/ 100', large: true, note: compare }),
        h('p', { class: 'muted small' }, `Average of ${plural(stats.dayCount, 'day')}${done ? ', plus 5 for this review.' : '. Completing the review adds 5.'}`)),
      barChart({
        label: 'Daily score by day', height: 170, series: [{ name: 'Score', values: stats.scores.map((s) => s.score), color: 'cyan' }],
        labels: stats.scores.map((s) => formatDay(s.iso, { weekday: 'short' })), target: { value: 100, label: 'Full marks' },
      }),
      facts.length > 0 && h('ul', { class: 'notices' }, facts.map((f) => h('li', null, f))));
  }

  function numbers({ applications, applicationTarget, outreach, outreachTarget, training, mind, admin }) {
    const units = state.settings?.units;
    return h('div', { class: 'week-numbers' },
      stat({ label: 'Applications', value: String(applications), note: `target ${applicationTarget}` }),
      stat({ label: 'Outreach', value: String(outreach), note: `target ${outreachTarget}` }),
      training && stat({ label: 'Training', value: training.planned ? `${training.done} of ${training.planned}` : String(training.workouts), note: training.planned ? 'planned sessions done' : 'workouts logged' }),
      training?.km > 0 && stat({ label: 'Running', value: formatDistance(training.km, units) }),
      mind && stat({ label: 'Meditation', value: formatNumber(mind.minutes), unit: 'min', note: `on ${plural(mind.days, 'day')}` }),
      mind?.sleep && stat({ label: 'Sleep', value: formatNumber(mind.sleep, 1), unit: 'h', note: 'average night' }),
      admin && stat({ label: 'Protein target', value: plural(admin.proteinDays, 'day'), note: `at ${admin.proteinTarget} g` }),
      admin && stat({ label: 'Spent', value: formatMoney(admin.spent), note: `logged on ${plural(admin.expenseDays, 'day')}` }));
  }

  function habitTable({ habits }) {
    if (!habits.length) return null;
    return h('section', { class: 'stack' }, h('h2', null, 'Habits'), h('div', { class: 'week-habits' }, habits.map((x) => progressBar({
      value: x.done, max: x.due, label: x.name, valueText: `${x.done} of ${x.due}`, showLabel: true,
    }))));
  }

  function waiting() {
    return h('section', { class: 'panel panel--flat' }, h('h2', null, `Opens Sunday, ${short(endOfWeek(week))}`),
      h('p', { class: 'muted' }, 'Three questions: what went well, what did not, and what next week is for. Until then the numbers here fill in as you log.'),
      h('div', { class: 'btn-row' }, button({ label: 'Go to today', onClick: () => { navigate('dashboard'); } })));
  }

  function removeRow(review) {
    return h('div', null, button({
      label: 'Delete review', kind: 'danger', small: true,
      onClick: async () => {
        if (!await confirmDialog({ title: 'Delete this review?', message: `Your notes for ${weekName(week)} are removed from every device. The daily scores stay.`, confirmLabel: 'Delete review', danger: true })) return;
        if (await attempt(() => repo.remove('weekly_reviews', review.id))) { form.reset(); toast('Review deleted.', { kind: 'ok' }); }
      },
    }));
  }

  function pastPanel(past, history) {
    const trend = history.toReversed().slice(-12);
    return panel({ title: 'Past reviews', class: 'panel--flat' },
      trend.length >= 3 && lineChart({
        label: 'Weekly score', height: 140, fromZero: true, labels: trend.map((r) => short(r.week_start)),
        series: [{ name: 'Weekly score', values: trend.map((r) => Number(r.score)), color: 'cyan' }],
      }),
      past.length
        ? h('ul', { class: 'rows' }, past.map((r) => h('li', null, h('a', { class: 'past-review', href: `#review?week=${r.week_start}` },
          h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, weekName(r.week_start)), h('span', { class: 'past-line' }, r.wins || r.misses || r.next_week)),
          h('span', { class: 'row-value' }, formatNumber(r.score)), icon('right', 18)))))
        : h('p', { class: 'muted' }, 'Finished reviews collect here, so you can read back what worked.'));
  }
}
