/** Everest Base Camp: trek dates, training by week, checklists, budget, notes (CLAUDE.md §7.5). */
import { h } from '../dom.js';
import { emptyState, moduleHeader, panel, renderSealed } from '../components/index.js';
import { isUnlocked } from '../../core/gate.js';
import { startOfWeek } from '../../util/dates.js';
import { goalProgress } from '../goal-progress.js';
import { savedAmount, savingsPanel } from '../savings.js';
import { ebcPlanMode, findRaceRun, trekStartOf } from '../training-plans.js';
import { checklistPanel } from './ebc-checklists.js';
import { planPanel } from './ebc-plan.js';
import { conflictNotice, notesPanel, trekCard } from './ebc-trek.js';
import { liveView, notice } from './half-shared.js';
import { allRuns, withRecordedTrek } from '../../core/training-match.js';
import { feetPanel } from './ebc-feet.js';
import { viewStyle } from '../live.js';

const TABLES = ['treks', 'trek_plan_sessions', 'checklist_items', 'savings_goals', 'savings_contributions', 'races', 'runs', 'run_plan_sessions', 'workouts', 'health_days', 'goals', 'settings'];

export async function render(root, { repo, navigate }) {
  const state = await repo.gateState();
  if (!isUnlocked('ebc', state)) {
    renderSealed(root, 'ebc', { goal: state.goals.find((g) => g.key === 'ebc'), navigate });
    return undefined;
  }
  await Promise.all([viewStyle('half'), viewStyle('ebc')]);
  const ui = { week: startOfWeek(repo.today()), list: 'gear' };

  return liveView(root, {
    repo, tables: TABLES,
    async draw({ first, redraw }) {
      const [progress, trek, planned, items, race, raceSessions, runs, goal, saved, savings, workouts, days, settings] = await Promise.all([
        goalProgress(repo, 'ebc'), repo.first('treks', {}), repo.list('trek_plan_sessions', { orderBy: 'date' }),
        repo.list('checklist_items', { orderBy: 'sort' }), repo.first('races', { kind: 'half' }),
        repo.list('run_plan_sessions'), repo.list('runs'), repo.first('goals', { key: 'ebc' }),
        savedAmount(repo, 'ebc'), savingsPanel(repo, 'ebc'), repo.list('workouts'), repo.list('health_days'), repo.settings(),
      ]);
      const sessions = withRecordedTrek(planned, workouts);
      const units = settings?.units ?? 'km';
      const done = goal?.status === 'done';
      const header = moduleHeader({
        title: 'Everest Base Camp', ring: { value: progress, animate: first },
        subtitle: done ? 'You completed the trek.' : 'Half of the ring is training, a quarter checklists, a quarter savings.',
      });
      if (!trek) {
        return [header, panel({}, emptyState({
          title: 'No trek set', body: 'Add the trek to get a training plan that counts back from its start.', actionLabel: 'Add Everest Base Camp trek',
          onAction: () => repo.save('treks', { name: 'Everest Base Camp' }),
        }))];
      }
      const todayIso = repo.today();
      const trekStart = trekStartOf(trek);
      const hasPlan = sessions.length > 0;
      savings.classList.add('col-5');
      const short = !done && trekStart >= todayIso && ebcPlanMode(sessions, trekStart) === 'finish_safely';
      return [
        header,
        conflictNotice(repo, { trek, race, raceDone: Boolean(findRaceRun(race, raceSessions, allRuns({ runs, workouts }))), navigate, hasPlan, done }),
        short && notice({
          warn: true, title: 'Short training plan',
          body: 'Training started less than 8 weeks before the trek, so packs and hikes stay lighter. Talk to your guide about a slower itinerary, or pick a later start.',
        }),
        h('div', { class: 'grid-12' },
          trekCard(repo, { trek, goal, done, hasPlan, todayIso, saved }),
          planPanel(repo, { sessions, trekStart, todayIso, units, halfActive: raceSessions.length > 0 }, ui, redraw),
          savings,
          feetPanel({ runs, workouts, days, units, todayIso }),
          checklistPanel(repo, { items, todayIso }, ui, redraw),
          notesPanel(repo, trek)),
      ];
    },
  });
}
