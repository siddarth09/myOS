/** Everest training by week, with phases and logged actuals. */
import { h } from '../dom.js';
import { badge, button, dataRow, emptyState, formModal, icon, panel, progressBar } from '../components/index.js';
import { addDays, diffDays, endOfWeek, formatDay, formatRange, startOfWeek } from '../../util/dates.js';
import { createTrainingPlans } from '../training-plans.js';
import { attempt } from '../live.js';
import { recordedText } from './ebc-feet.js';
import { plural } from '../../util/format.js';

const KINDS = {
  stairs: 'Stairs', weighted_hike: 'Weighted hike', cardio_base: 'Easy cardio', strength: 'Strength', back_to_back: 'Back-to-back hike', rest: 'Rest',
};
const PHASES = {
  base: ['Base', 'Easy cardio and strength.'],
  build: ['Build', 'Stairs with a pack, and longer hikes.'],
  peak: ['Peak', 'Big weekends on tired legs.'],
  taper: ['Taper', 'Less work, so you start fresh.'],
};
const TAPER_DAYS = 14;

/** The generator's phase is not stored; the week's date and its sessions show it. */
export function phaseOf(monday, sessions, trekStart) {
  if (addDays(monday, 6) >= addDays(trekStart, -TAPER_DAYS)) return 'taper';
  const upTo = sessions.filter((s) => s.date <= addDays(monday, 6));
  if (upTo.some((s) => s.kind === 'back_to_back')) return 'peak';
  return upTo.some((s) => ['stairs', 'weighted_hike'].includes(s.kind)) ? 'build' : 'base';
}

const minutes = (n) => (n >= 90 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}` : `${n} min`);
const amounts = (t) => [t?.minutes && minutes(Number(t.minutes)), t?.pack_kg > 0 && `${t.pack_kg} kg pack`, t?.floors > 0 && plural(t.floors, 'floor')].filter(Boolean).join(', ');

/** A session covered by a recorded activity opens with its time filled in; saving it adds what a watch cannot know. */
function openCompleteForm(repo, s) {
  const stored = s.completed && !s.recorded;
  const from = s.actual ?? (s.recorded ? { ...s.target, minutes: Math.round(s.recorded.duration_min), floors: null } : s.target) ?? {};
  const carries = ['stairs', 'weighted_hike', 'back_to_back'].includes(s.kind);
  formModal({
    title: `${KINDS[s.kind]}, ${formatDay(s.date)}`,
    submitLabel: s.completed ? 'Save session' : 'Mark complete',
    fields: [
      amounts(s.target) && h('p', { class: 'muted span-2' }, `Planned: ${amounts(s.target)}.`),
      { label: 'Time', name: 'minutes', type: 'number', min: 1, max: 1440, step: 1, inputmode: 'numeric', required: true, suffix: 'min', value: from.minutes },
      carries && { label: 'Pack weight', name: 'pack_kg', type: 'number', min: 0, max: 60, step: 0.5, suffix: 'kg', value: from.pack_kg },
      s.kind === 'stairs' && { label: 'Floors climbed', name: 'floors', type: 'number', min: 0, max: 2000, step: 1, inputmode: 'numeric', value: from.floors },
      { label: 'Notes', name: 'notes', type: 'textarea', rows: 2, maxlength: 2000, value: s.actual?.notes },
    ],
    onSubmit: (data) => repo.save('trek_plan_sessions', { id: s.id, completed: true, actual: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null)) }),
    onDelete: stored ? () => repo.save('trek_plan_sessions', { id: s.id, completed: false, actual: null }) : undefined,
    deleteLabel: 'Mark not done',
    deleteMessage: 'This clears what you logged for the session. The planned session stays.',
  });
}

function sessionRow(repo, s, { todayIso, units }) {
  const rest = s.kind === 'rest';
  const missed = !rest && !s.completed && s.date < todayIso;
  const state = rest ? null : s.completed ? badge('Done', 'ok') : s.date === todayIso ? badge('Today', 'cyan') : missed ? badge('Not logged', 'warn') : null;
  const row = dataRow({
    title: h('span', null, h('span', { class: 'plan-day' }, formatDay(s.date, { weekday: 'short' })), ' ', KINDS[s.kind]),
    badge: state, done: s.completed,
    meta: [
      amounts(s.target) && h('span', { class: 'plan-actual' }, amounts(s.target)),
      !/^Rest day\./.test(s.description ?? '') && h('span', { class: 'plan-desc' }, s.description),
      s.recorded && h('span', { class: 'plan-actual' }, `Recorded: ${recordedText(s.recorded, units)}.`),
      s.completed && s.actual && h('span', { class: 'plan-actual' }, `Did ${amounts(s.actual)}${s.actual.notes ? `. ${s.actual.notes}` : ''}`),
    ],
  });
  row.classList.add('plan-row');
  if (rest) row.classList.add('plan-row--rest');
  if (!rest && (s.completed || s.date <= todayIso)) {
    row.append(h('span', { class: 'plan-row-action' }, button({
      label: s.recorded ? 'Add details' : s.completed ? 'Edit session' : 'Mark complete', small: true, kind: s.date === todayIso && !s.completed ? 'primary' : 'ghost', onClick: () => openCompleteForm(repo, s),
    })));
  }
  return row;
}

/** @param {{ week: string }} ui week: the Monday shown, kept by the view between redraws */
export function planPanel(repo, { sessions, trekStart, todayIso, units, halfActive }, ui, redraw) {
  if (!sessions.length) {
    const possible = diffDays(todayIso, trekStart) > 0;
    return panel({ title: 'Training plan', class: 'col-7 ebc-plan' }, emptyState({
      title: 'No plan yet',
      body: possible ? 'The plan counts back from your start date and fits around your half marathon runs.' : 'The start date has passed. Pick a later one with Edit trek, then build the plan.',
      actionLabel: possible ? 'Build plan' : null,
      onAction: () => attempt(() => createTrainingPlans(repo, { only: 'ebc' }), 'Everest plan ready.'),
    }));
  }
  const first = startOfWeek(sessions[0].date);
  const last = startOfWeek(sessions.at(-1).date);
  const clamp = (w) => (w < first ? first : w > last ? last : w);
  const monday = clamp(ui.week);
  const week = sessions.filter((s) => s.date >= monday && s.date <= endOfWeek(monday));
  const work = week.filter((s) => s.kind !== 'rest');
  const [phase, about] = PHASES[phaseOf(monday, sessions, trekStart)];
  const total = Math.round(diffDays(first, last) / 7) + 1;
  const no = Math.round(diffDays(first, monday) / 7) + 1;
  const go = (w) => () => { ui.week = clamp(w); redraw(); };
  const nav = (name, label, w, off) => h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': label, disabled: off, on: { click: go(w) } }, icon(name, 20));
  const thisWeek = clamp(startOfWeek(todayIso));

  return panel({
    title: 'Training plan', class: 'col-7 ebc-plan',
    actions: [monday !== thisWeek && { label: 'This week', onClick: go(thisWeek) },
      nav('left', 'Previous week', addDays(monday, -7), monday === first), nav('right', 'Next week', addDays(monday, 7), monday === last)],
  },
  h('div', { class: 'ebc-week' },
    h('p', { 'aria-live': 'polite' }, h('strong', null, `Week ${no} of ${total}`), `, ${formatRange(monday, addDays(monday, 6))}`),
    h('p', { class: 'muted small' }, `${phase} phase. ${about}`)),
  work.length > 0 && progressBar({ value: work.filter((s) => s.completed).length, max: work.length, label: 'Sessions done', valueText: `${work.filter((s) => s.completed).length} of ${work.length}`, showLabel: true }),
  week.length ? h('div', { class: 'rows' }, week.map((s) => sessionRow(repo, s, { todayIso, units })))
    : h('p', { class: 'muted' }, 'No trek sessions this week. Your half marathon plan covers it.'),
  halfActive && week.length > 0 && week.length < 7 && h('p', { class: 'muted small' }, 'Days not listed here are runs from your half marathon plan.'));
}
