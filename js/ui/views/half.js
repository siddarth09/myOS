/** Half marathon: race, plan, run log (CLAUDE.md §7.4). */
import { h } from '../dom.js';
import { badge, button, dataRow, emptyState, moduleHeader, panel, renderSealed } from '../components/index.js';
import { isUnlocked } from '../../core/gate.js';
import { formatDay } from '../../util/dates.js';
import { formatDistance, formatDuration, formatPace } from '../../util/format.js';
import { goalProgress } from '../goal-progress.js';
import { findRaceRun, halfPlanMode, settleRaceGoal } from '../training-plans.js';
import { calendarPanel, mileagePanel, weekPanel } from './half-plan.js';
import { modeNotice, openPlanForm, raceCard } from './half-race.js';
import { RUN_KINDS, askDeleteRun, openRunForm } from './half-run-form.js';
import { LONG_DATE, SHORT_DATE, liveView } from './half-shared.js';
import { viewStyle } from '../live.js';

const TABLES = ['races', 'run_plan_sessions', 'runs', 'goals', 'settings'];
const PAGE = 8;

function runRow(repo, run, sessions, units) {
  const session = sessions.find((s) => s.id === run.plan_session_id);
  return dataRow({
    title: `${formatDistance(run.distance_km, units)}, ${formatDay(run.date, SHORT_DATE)}`,
    badge: badge(RUN_KINDS[run.kind] ?? 'Run'),
    meta: [
      [formatDuration(run.duration_s), run.effort && `effort ${run.effort} of 10`, session && 'planned'].filter(Boolean).join(', '),
      run.notes && h('span', { class: 'run-notes' }, run.notes),
    ],
    value: formatPace(run.distance_km > 0 ? run.duration_s / run.distance_km : null, units),
    onEdit: () => openRunForm(repo, { run }),
    onDelete: () => askDeleteRun(repo, run, units),
  });
}

function runsPanel(repo, { runs, sessions, units }, ui, redraw) {
  const shown = runs.slice(0, ui.shown);
  return panel({ title: 'Runs', class: 'col-5' },
    runs.length
      ? h('div', { class: 'rows' }, shown.map((r) => runRow(repo, r, sessions, units)))
      : emptyState({ title: 'No runs yet', body: 'Log your first run. If it matches a planned day, it is linked for you.', actionLabel: 'Log run', onAction: () => openRunForm(repo) }),
    runs.length > shown.length && button({ label: `Show ${Math.min(runs.length - shown.length, 20)} more`, small: true, onClick: () => { ui.shown += 20; redraw(); } }));
}

export async function render(root, { repo, navigate }) {
  const state = await repo.gateState();
  if (!isUnlocked('half_marathon', state)) {
    renderSealed(root, 'half_marathon', { goal: state.goals.find((g) => g.key === 'half_marathon'), navigate });
    return undefined;
  }
  await viewStyle('half');
  // A race logged from quick log has not marked the goal yet.
  await settleRaceGoal(repo);
  const ui = { month: repo.today(), selected: null, shown: PAGE };

  return liveView(root, {
    repo, tables: TABLES,
    async draw({ first, redraw }) {
      const [progress, settings, race, sessions, runs] = await Promise.all([
        goalProgress(repo, 'half_marathon'), repo.settings(), repo.first('races', { kind: 'half' }),
        repo.list('run_plan_sessions', { orderBy: 'date' }), repo.list('runs', { orderBy: 'date', desc: true }),
      ]);
      const units = settings?.units ?? 'km';
      const todayIso = repo.today();
      const raceRun = findRaceRun(race, sessions, runs);
      const data = { race, raceRun, sessions, runs, units, todayIso };
      const subtitle = raceRun ? 'You finished your half marathon.'
        : race ? `Train for ${race.name} on ${formatDay(race.race_date, LONG_DATE)}.` : 'Train for your first half marathon.';
      const header = moduleHeader({
        title: 'Half marathon', subtitle, ring: { value: progress, animate: first },
        actions: [{ label: 'Log run', icon: 'plus', onClick: () => openRunForm(repo) }],
      });
      if (!race) {
        return [header, panel({}, emptyState({
          title: 'No race set', body: 'Add your race and the plan counts back from its date.', actionLabel: 'Add the BAA Half Marathon',
          onAction: () => repo.save('races', { kind: 'half' }),
        }))];
      }
      return [
        header,
        modeNotice(halfPlanMode(sessions), data),
        h('div', { class: 'grid-12' },
          raceCard(repo, data),
          sessions.length ? weekPanel(repo, data) : panel({ title: 'Training plan', class: 'col-7' }, emptyState({
            title: 'No plan yet', body: 'The plan counts back 16 weeks from race day, with easy base weeks before that.', actionLabel: 'Build plan',
            onAction: () => openPlanForm(repo, { exists: false }),
          })),
          mileagePanel(data),
          calendarPanel(repo, data, ui, redraw),
          runsPanel(repo, data, ui, redraw)),
      ];
    },
  });
}
