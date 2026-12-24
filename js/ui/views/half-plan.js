/** Half plan panels: this week, the month calendar, and the weekly distance chart. */
import { h } from '../dom.js';
import { badge, barChart, button, dataRow, icon, panel } from '../components/index.js';
import { addDays, addMonths, endOfMonth, endOfWeek, formatDay, formatRange, rangeDays, startOfMonth, startOfWeek } from '../../util/dates.js';
import { formatDistance, formatPace, kmToMi } from '../../util/format.js';
import { effortText } from './half-watch.js';
import { RUN_KINDS, openRunForm } from './half-run-form.js';

export const KIND_LABEL = { ...RUN_KINDS, rest: 'Rest', cross: 'Cross-training' };
const CELL_LABEL = { ...RUN_KINDS, intervals: 'Intvl', rest: '', cross: 'Cross' };
const isRun = (s) => !['rest', 'cross'].includes(s.kind);

/** @returns {'done'|'missed'|'today'|'planned'|'rest'} */
export function sessionState(s, todayIso) {
  if (!isRun(s)) return 'rest';
  if (s.completed_run_id) return 'done';
  if (s.date === todayIso) return 'today';
  return s.date < todayIso ? 'missed' : 'planned';
}

const STATE_BADGE = { done: ['Done', 'ok'], missed: ['Not logged', 'warn'], today: ['Today', 'cyan'] };

const target = (s, units) => [
  s.target_km && formatDistance(s.target_km, units), s.target_pace_s_per_km && `about ${formatPace(s.target_pace_s_per_km, units)}`,
].filter(Boolean).join(', ');

/** One planned day with its instructions and what was run. */
function sessionRow(repo, s, { runs, units, todayIso }) {
  const state = sessionState(s, todayIso);
  const run = s.completed_run_id && runs.find((r) => r.id === s.completed_run_id);
  const [text, kind] = STATE_BADGE[state] ?? [];
  const canLog = isRun(s) && !run && s.date <= todayIso;
  const row = dataRow({
    title: h('span', null, h('span', { class: 'plan-day' }, formatDay(s.date, { weekday: 'short' })), ' ', KIND_LABEL[s.kind]),
    badge: text && badge(text, kind),
    meta: [
      !/^Rest day\./.test(s.description ?? '') && h('span', { class: 'plan-desc' }, s.description),
      run && h('span', { class: 'plan-actual' },
        [`Ran ${formatDistance(run.distance_km, units)}${run.duration_s ? ` at ${formatPace(run.duration_s / run.distance_km, units)}` : ''}`, effortText(run)].filter(Boolean).join(', '),
        run.imported && '. Recorded by Google Health.'),
    ],
    value: target(s, units) ? h('span', { class: 'plan-target' }, formatDistance(s.target_km, units),
      s.target_pace_s_per_km && h('span', { class: 'plan-pace' }, formatPace(s.target_pace_s_per_km, units))) : null,
    done: state === 'done',
  });
  row.classList.add('plan-row');
  if (state === 'rest') row.classList.add('plan-row--rest');
  if (canLog || (run && !run.imported)) {
    row.append(h('span', { class: 'plan-row-action' }, button({
      label: run ? 'Edit run' : 'Log run', small: true, kind: state === 'today' ? 'primary' : 'ghost',
      onClick: () => openRunForm(repo, run ? { run } : { session: s }),
    })));
  }
  return row;
}

function weekName(no, sessions) {
  if (no >= 1) return `week ${no} of 16`;
  const start = sessions.find((s) => s.week_no === 1);
  return `base week${start ? ` (the 16-week build starts ${formatDay(start.date, { month: 'long', day: 'numeric' })})` : ''}`;
}

/** @param {{ sessions: object[], runs: object[], units: string, todayIso: string }} data */
export function weekPanel(repo, data) {
  const { sessions, runs, units, todayIso } = data;
  const from = startOfWeek(todayIso);
  const to = endOfWeek(todayIso);
  const week = sessions.filter((s) => s.date >= from && s.date <= to);
  const planned = week.reduce((sum, s) => sum + Number(s.target_km ?? 0), 0);
  const ran = runs.filter((r) => r.date >= from && r.date <= to).reduce((sum, r) => sum + Number(r.distance_km ?? 0), 0);
  const no = week.find((s) => s.date >= todayIso)?.week_no ?? week.at(-1)?.week_no;
  const next = sessions.find((s) => s.date > to);
  return panel({ title: 'This week', class: 'col-7 half-week' },
    week.length > 0 && h('p', { class: 'muted small plan-week-line' },
      `${formatRange(from, to)}, ${weekName(no, sessions)}. ${formatDistance(ran, units)} of ${formatDistance(planned, units)} run.`),
    week.length > 0 ? h('div', { class: 'rows' }, week.map((s) => sessionRow(repo, s, data)))
      : h('p', { class: 'muted' }, next ? `Nothing planned this week. Your next session is ${formatDay(next.date)}.` : 'No sessions left in this plan. Set the next race date to build a new one.'));
}

function dayCell(date, { session, dayRuns, todayIso, month, selected, units, onPick }) {
  const state = session ? sessionState(session, todayIso) : null;
  const ran = dayRuns.reduce((sum, r) => sum + Number(r.distance_km ?? 0), 0);
  const shown = ran || (session && isRun(session) ? Number(session.target_km) : 0);
  const extra = !session?.completed_run_id && ran > 0;
  const words = [
    formatDay(date, { weekday: 'long', month: 'long', day: 'numeric' }), session && KIND_LABEL[session.kind],
    session?.target_km && formatDistance(session.target_km, units), { done: 'done', missed: 'not logged' }[state], ran > 0 && `ran ${formatDistance(ran, units)}`,
  ].filter(Boolean).join(', ');
  return h('button', {
    type: 'button', class: ['day-cell', 'plan-cell', date.slice(0, 7) !== month && 'plan-cell--outside', session?.kind === 'race' && 'plan-cell--race'],
    dataset: { state: state === 'done' || extra ? 'done' : state === 'missed' ? 'missed' : state && state !== 'rest' ? 'planned' : null, key: `day-${date}` },
    'aria-current': date === todayIso ? 'date' : null, 'aria-pressed': String(date === selected), 'aria-label': words,
    on: { click: () => onPick(date) },
  },
  h('span', { class: 'plan-cell-day' }, Number(date.slice(8)), (state === 'done' || extra) && icon('check', 12)),
  h('span', { class: 'plan-cell-kind' }, session ? CELL_LABEL[session.kind] : extra ? 'Run' : ''),
  shown > 0 && h('span', { class: 'plan-cell-km' }, Number((units === 'mi' ? kmToMi(shown) : shown).toFixed(1))));
}

/** @param {{ month: string, selected: string|null }} ui kept by the view between redraws */
export function calendarPanel(repo, data, ui, redraw) {
  const { sessions, runs, units, todayIso } = data;
  const first = startOfMonth(ui.month);
  const days = rangeDays(startOfWeek(first), endOfWeek(endOfMonth(first)));
  const byDate = new Map(sessions.map((s) => [s.date, s]));
  const move = (n) => () => { ui.month = addMonths(first, n); ui.selected = null; redraw(); };
  const nav = (name, label, n) => h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': label, on: { click: move(n) } }, icon(name, 20));
  const onPick = (date) => { ui.selected = ui.selected === date ? null : date; redraw(); };
  const chosen = ui.selected;
  const session = chosen && byDate.get(chosen);
  const loose = chosen ? runs.filter((r) => r.date === chosen && r.id !== session?.completed_run_id) : [];

  return panel({
    title: h('span', { 'aria-live': 'polite' }, formatDay(first, { month: 'long', year: 'numeric' })), class: 'col-7',
    actions: [
      todayIso.slice(0, 7) !== first.slice(0, 7) && { label: 'Today', onClick: () => { ui.month = todayIso; ui.selected = null; redraw(); } },
      nav('left', 'Previous month', -1), nav('right', 'Next month', 1),
    ],
  },
  h('div', { class: 'day-grid plan-weekdays', 'aria-hidden': 'true' }, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('span', null, d))),
  h('div', { class: 'day-grid plan-calendar' }, days.map((date) => dayCell(date, {
    session: byDate.get(date), dayRuns: runs.filter((r) => r.date === date), todayIso, month: first.slice(0, 7), selected: chosen, units, onPick,
  }))),
  h('ul', { class: 'plan-key', 'aria-label': 'Key' },
    [['done', 'Done'], ['planned', 'Planned'], ['missed', 'Not logged']].map(([k, label]) => h('li', { dataset: { state: k } }, label)),
    h('li', { class: 'muted' }, `Distances in ${units}`)),
  chosen && h('div', { class: 'plan-detail' },
    h('h3', null, formatDay(chosen, { weekday: 'long', month: 'long', day: 'numeric' })),
    h('div', { class: 'rows' }, session && sessionRow(repo, session, data), loose.map((r) => dataRow({
      title: `${RUN_KINDS[r.kind] ?? 'Run'}, not linked to the plan`, meta: r.imported ? 'Recorded by Google Health' : r.notes, value: formatDistance(r.distance_km, units),
      onEdit: r.imported ? undefined : () => openRunForm(repo, { run: r }),
    }))),
    !session && !loose.length && h('p', { class: 'muted' }, 'Nothing planned or logged.'),
    !session && chosen <= todayIso && h('div', null, button({ label: 'Log run on this day', small: true, onClick: () => openRunForm(repo, { date: chosen }) }))));
}

/** Weekly planned against actual distance: the last 7 weeks, this one, and the next 4. */
export function mileagePanel({ sessions, runs, units, todayIso }) {
  const thisWeek = startOfWeek(todayIso);
  const starts = [...sessions, ...runs].map((x) => x.date).sort();
  const first = starts.length ? startOfWeek(starts[0]) : thisWeek;
  const last = starts.length ? startOfWeek(starts.at(-1)) : thisWeek;
  let from = addDays(thisWeek, -49);
  if (from < first) from = first < thisWeek ? first : thisWeek;
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(from, i * 7)).filter((w) => w <= last || w <= thisWeek);
  const total = (rows, w, col) => {
    const to = addDays(w, 6);
    const km = rows.filter((r) => r.date >= w && r.date <= to).reduce((sum, r) => sum + Number(r[col] ?? 0), 0);
    return Number((units === 'mi' ? kmToMi(km) : km).toFixed(1));
  };
  if (!starts.length) return panel({ title: 'Weekly distance', class: 'col-5' }, h('p', { class: 'muted' }, 'Planned and run distance per week appears here once there is a plan or a run.'));
  return panel({ title: 'Weekly distance', class: 'col-5' },
    h('p', { class: 'muted small' }, 'Weeks start on Monday.'),
    barChart({
      labels: weeks.map((w) => (w === thisWeek ? 'Now' : formatDay(w, { month: 'numeric', day: 'numeric' }))),
      series: [
        { name: 'Planned', values: weeks.map((w) => total(sessions, w, 'target_km')), color: 'muted' },
        { name: 'Run', values: weeks.map((w) => (w > thisWeek ? null : total(runs, w, 'distance_km'))), color: 'cyan' },
      ],
      height: 220, unit: units, label: 'Weekly distance, planned and run',
    }));
}
