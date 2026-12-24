/** Fitness: the body map, workout log, records, weekly count and body measurements (CLAUDE.md §7.6). */
import { h } from '../dom.js';
import { badge, barChart, emptyState, moduleHeader, panel, renderSealed } from '../components/index.js';
import { goalProgress } from '../goal-progress.js';
import { isUnlocked } from '../../core/gate.js';
import { formatNumber, plural } from '../../util/format.js';
import { addDays, startOfWeek } from '../../util/dates.js';
import { askDelete, dayInText, groupBy, lastWeeks, rowList, shortDay } from './habits-kit.js';
import { byExercise, EPLEY_MAX_REPS, kg, personalRecords, setsText } from './fitness-stats.js';
import { KINDS, openWorkoutEditor } from './fitness-editor.js';
import { bodyPanel } from './fitness-body.js';
import { stepsPanel } from './fitness-steps.js';
import { recoveryPanel } from './fitness-recovery.js';
import { withSource } from './health-source.js';
import { bodyMapPanel, disposeBodyMap } from './fitness-body-map.js';
import { muscleLoad } from '../../core/muscles.js';
import { live } from '../live.js';

const GOAL = 'fitness_mind';
const WEEKLY_TARGET = 3; // what goal progress counts as a full week (CLAUDE.md §8)
const CHART_WEEKS = 12;

/** @param {HTMLElement} root @param {{repo: object, navigate: Function}} ctx */
export async function render(root, { repo, navigate }) {
  const ui = {};

  async function load() {
    const gate = await repo.gateState();
    if (!isUnlocked(GOAL, gate)) return { sealed: true, gate };
    const [workouts, sets, metrics, runs, steps, days, sleep, progress] = await Promise.all([
      repo.list('workouts', { orderBy: 'date', desc: true }), repo.list('workout_sets'), repo.list('body_metrics', { orderBy: 'date', desc: true }), repo.list('runs'), repo.list('step_logs'), repo.list('health_days'), repo.list('sleep_logs'), goalProgress(repo, GOAL),
    ]);
    return { gate, workouts, sets, metrics, runs, steps, days, sleep, progress, today: repo.today() };
  }

  const view = await live(root, repo, {
    styles: ['habits', 'fitness'], load, draw,
    tables: ['workouts', 'workout_sets', 'body_metrics', 'runs', 'step_logs', 'health_days', 'sleep_logs', 'meditation_sessions', 'offers', 'settings', 'goals'],
  });
  return () => { view.stop(); disposeBodyMap(ui); };

  function draw({ sealed, gate, workouts, sets, metrics, runs, steps, days, sleep, progress, today }) {
    if (sealed) {
      const frame = document.createDocumentFragment();
      renderSealed(frame, GOAL, { goal: gate.goals.find((g) => g.key === GOAL), navigate });
      return [frame];
    }
    const setsOf = groupBy(sets, (s) => s.workout_id);
    const edit = (o = {}) => openWorkoutEditor(repo, { workouts, sets, ...o });
    const lastWithSets = workouts.find((w) => setsOf.has(w.id));
    // Goal progress counts a run as a workout, so the weekly count does too.
    const active = [...workouts, ...runs].map((x) => x.date).filter((iso) => iso <= today).sort();
    const thisWeek = active.filter((iso) => iso >= startOfWeek(today)).length;
    const records = personalRecords(workouts, sets);

    return [
      moduleHeader({
        title: 'Fitness',
        ring: { value: progress, color: 'violet', label: 'Fitness and mind progress' },
        subtitle: active.length ? `${thisWeek} of ${WEEKLY_TARGET} workouts this week. Last one: ${dayInText(active.at(-1), today)}.` : `Aim for ${WEEKLY_TARGET} workouts a week.`,
        actions: [{ label: 'Log workout', icon: 'plus', onClick: () => { edit(); } },
          lastWithSets && { label: 'Repeat last workout', icon: 'repeat', kind: 'ghost', onClick: () => { edit({ copyFrom: lastWithSets }); } }],
      }),
      h('div', { class: 'grid-12' },
        h('div', { class: 'col-12' }, bodyMapPanel({ workouts, sets, today, ui, onLog: () => { edit(); } })),
        h('div', { class: 'col-12' }, recoveryPanel({ days, sleep, metrics, today })),
        h('div', { class: 'col-7 stack stack--lg' }, workoutPanel(), recordPanel()),
        h('div', { class: 'col-5 stack stack--lg' }, weekPanel(), stepsPanel({ steps, today }), bodyPanel({ repo, metrics, today, ui, redraw: () => view.redraw() }))),
    ];

    function workoutPanel() {
      if (!workouts.length) {
        return panel({ title: 'Workouts' }, emptyState({ title: 'No workouts yet', body: 'Log your first one: name the exercise, then add weight and reps for each set. Next time you can repeat it in one tap.', actionLabel: 'Log workout', onAction: () => { edit(); } }));
      }
      return panel({ title: 'Workouts' }, rowList({
        rows: workouts, state: ui, key: 'workouts', redraw: () => view.redraw(),
        toRow: (w) => {
          const own = setsOf.get(w.id) ?? [];
          const groups = byExercise(own);
          const [name, ...rest] = w.source && w.notes ? w.notes.split('\n') : [KINDS[w.kind] ?? w.kind, ...(w.notes ? [w.notes] : [])];
          const open = ui.open?.has(w.id);
          const more = groups.length > 0 && h('button', {
            type: 'button', class: 'workout-more', 'aria-expanded': String(Boolean(open)), dataset: { focus: `sets-${w.id}` },
            on: { click: () => { ui.open ??= new Set(); if (!ui.open.delete(w.id)) ui.open.add(w.id); view.redraw(); } },
          }, `${plural(groups.length, 'exercise')}, ${plural(own.length, 'set')}`, h('span', { class: 'sr-only' }, ` in ${name}, ${dayInText(w.date, today)}`));
          return {
            title: `${name}, ${dayInText(w.date, today)}`,
            badge: withSource(w, w.duration_min && badge(`${formatNumber(w.duration_min)} min`)),
            meta: h('div', { class: 'workout-sets' }, groups.length > 0 && h('div', { class: 'cluster' }, more, h('span', null, focusOf(w, own))),
              open && h('ul', { class: 'workout-list' }, groups.map((g) => h('li', null, h('span', { class: 'workout-exercise' }, g.name), h('span', null, setsText(g.sets))))),
              rest.length > 0 && (open || !groups.length) && h('span', { class: 'workout-notes' }, rest.join('\n'))),
            onEdit: () => edit({ workout: w }), onDelete: () => askDelete(repo, 'workouts', w, 'this workout', 'This removes the workout and its sets from every device.'),
          };
        },
      }));
    }

    function weekPanel() {
      const weeks = lastWeeks(today, CHART_WEEKS);
      const values = weeks.map((monday) => active.filter((iso) => iso >= monday && iso <= addDays(monday, 6)).length);
      return panel({ title: 'Workouts per week' }, active.length
        ? [barChart({ labels: weeks.map(shortDay), series: [{ name: 'Workouts', values, color: 'cyan' }], height: 170, label: `Workouts per week, last ${CHART_WEEKS} weeks, by week start`, target: { value: WEEKLY_TARGET, label: 'Target' }, format: (v) => formatNumber(v) }), runs.length > 0 && h('p', { class: 'muted small' }, 'Includes runs from your half marathon log.')]
        : h('p', { class: 'muted' }, `Your weekly count appears here after the first workout. The target is ${WEEKLY_TARGET}.`));
    }

    function recordPanel() {
      if (!records.length) return panel({ title: 'Personal records' }, h('p', { class: 'muted' }, 'Records appear once a workout has sets with weight or reps.'));
      const shown = ui.records ? records : records.slice(0, 8);
      return panel({ title: 'Personal records' },
        h('div', { class: 'table-wrap scroll-x', tabindex: '0', role: 'group', 'aria-label': 'Personal records, scrolls sideways' }, h('table', { class: 'table records' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Exercise'), h('th', { scope: 'col', class: 'num' }, 'Heaviest set'), h('th', { scope: 'col', class: 'num' }, 'Est. one-rep max'))),
          h('tbody', null, shown.map((r) => h('tr', null, h('th', { scope: 'row' }, r.name),
            h('td', { class: 'num' }, r.heaviest ? cell(kg(r.heaviest.weight), `${r.heaviest.reps ? `× ${r.heaviest.reps}, ` : ''}${shortDay(r.heaviest.date)}`) : r.mostReps ? cell(plural(r.mostReps.reps, 'rep'), `no weight, ${shortDay(r.mostReps.date)}`) : '–'),
            h('td', { class: 'num' }, r.best ? cell(`${formatNumber(r.best.value, 1)} kg`, `from ${kg(r.best.weight)} × ${r.best.reps}`) : '–')))))),
        records.length > shown.length && h('div', null, h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: () => { ui.records = true; view.redraw(); } } }, `Show all ${records.length} exercises`)),
        h('p', { class: 'muted small' }, `One-rep max uses the Epley formula: weight × (1 + reps ÷ 30), from sets of ${EPLEY_MAX_REPS} reps or fewer.`));
    }
  }
}

/** The three muscles a workout trained most. */
const focusOf = (workout, sets) => muscleLoad([workout], sets, { from: workout.date, to: workout.date, weeks: 1 }).muscles
  .filter((m) => m.sets >= 1).sort((a, b) => b.sets - a.sets).slice(0, 3).map((m) => m.label).join(', ');

const cell = (main, note) => [h('span', { class: 'record-main' }, main), h('span', { class: 'record-note' }, note)];
