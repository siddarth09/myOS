/** Trek card, trek form, race-date check, notes, and finishing the trek. */
import { h } from '../dom.js';
import { button, confirmDialog, emptyState, formModal, panel, stat, toast } from '../components/index.js';
import { addDays, diffDays, formatDay } from '../../util/dates.js';
import { formatMoney, plural } from '../../util/format.js';
import { createTrainingPlans, trekStartOf } from '../training-plans.js';
import { LONG_DATE, SHORT_DATE, notice } from './half-shared.js';
import { attempt } from '../live.js';

/** Typical trek length from Lukla and back, and the travel around it. */
const TREK_DAYS = { min: 12, max: 14 };
const FLIGHTS_OUT_DAYS = 2;
const FLIGHTS_HOME_DAYS = { min: 2, max: 4 }; // the longer end leaves two days for Lukla weather
/** Closer than this, the trek and the race still get in each other's way. */
const RECOVERY_DAYS = 14;

/**
 * The dates that matter when a trek and a race are close.
 * @returns {null | { kind: 'overlap'|'before'|'after', leave: string, homeFrom: string, homeTo: string, gap: number }}
 *   gap: whole days between getting home (the late case) and the race, or between the race and leaving
 */
export function raceConflict(trekStart, raceDate) {
  if (!trekStart || !raceDate) return null;
  const leave = addDays(trekStart, -FLIGHTS_OUT_DAYS);
  const homeFrom = addDays(trekStart, TREK_DAYS.min - 1 + FLIGHTS_HOME_DAYS.min);
  const homeTo = addDays(trekStart, TREK_DAYS.max - 1 + FLIGHTS_HOME_DAYS.max);
  const dates = { leave, homeFrom, homeTo };
  if (raceDate >= leave && raceDate <= homeTo) return { kind: 'overlap', gap: 0, ...dates };
  if (raceDate > homeTo && diffDays(homeTo, raceDate) < RECOVERY_DAYS) return { kind: 'before', gap: diffDays(homeTo, raceDate), ...dates };
  if (raceDate < leave && diffDays(raceDate, leave) < RECOVERY_DAYS) return { kind: 'after', gap: diffDays(raceDate, leave), ...dates };
  return null;
}

export function conflictNotice(repo, { trek, race, raceDone, navigate, hasPlan, done }) {
  if (!race || raceDone || done) return null;
  const start = trekStartOf(trek);
  const c = raceConflict(start, race.race_date);
  if (!c) return null;
  const day = (iso) => formatDay(iso, SHORT_DATE);
  const title = {
    overlap: 'Your trek and your race overlap', before: 'Your race is close behind the trek', after: 'Your trek is close behind the race',
  }[c.kind];
  const facts = `Walking from ${day(start)} takes about ${TREK_DAYS.min}–${TREK_DAYS.max} days. With flights and spare days for Lukla weather, you would leave Boston around ${day(c.leave)} and be home between ${day(c.homeFrom)} and ${day(c.homeTo)}. ${race.name} is on ${day(race.race_date)}.`;
  const effect = {
    overlap: 'You could be away on race day.',
    before: `That leaves ${plural(c.gap, 'day')} to recover and get over jet lag if you are home late, and the last weeks of half training fall during the trek.`,
    after: `That leaves ${plural(c.gap, 'day')} between the race and your flight.`,
  }[c.kind];
  return notice({
    warn: true, title, body: [facts, `${effect} Move either date, or keep both. It is your call.`],
    actions: [
      button({ label: 'Change trek dates', small: true, onClick: () => openTrekForm(repo, trek, { hasPlan }) }),
      button({ label: 'Open half marathon', small: true, onClick: () => { navigate('half'); } }),
    ],
  });
}

export async function regenerateEbc(repo) {
  const { ebc } = await createTrainingPlans(repo, { only: 'ebc', replaceFuture: true });
  if (ebc.skipped) throw new Error(ebc.reason === 'sealed' ? 'This goal is sealed. It unlocks with your offer.' : 'The trek is missing. Add it first.');
  toast({
    full: 'Everest plan ready.', compressed: 'Everest plan ready. Fewer than 16 weeks left, so each phase is shorter.',
    finish_safely: ebc.created ? 'Everest plan ready. Fewer than 8 weeks left, so the loads stay light.' : 'No days left to train before this start date.',
  }[ebc.mode], { kind: ebc.created ? 'ok' : 'warn' });
}

export async function askRegenerateEbc(repo, reason = '') {
  const yes = await confirmDialog({
    title: 'Regenerate future sessions?',
    message: `${reason}This replaces trek sessions after today that are not completed, and fits them around your half marathon plan. Completed and past sessions stay.`,
    confirmLabel: 'Regenerate sessions', cancelLabel: 'Keep the current plan',
  });
  if (yes) await attempt(() => regenerateEbc(repo));
}

export function openTrekForm(repo, trek, { hasPlan }) {
  formModal({
    title: 'Edit trek',
    submitLabel: 'Save trek',
    values: trek,
    fields: [
      { label: 'Trek', name: 'name', required: true, maxlength: 120, wide: true },
      { label: 'Planned start', name: 'planned_start', type: 'date', wide: true, hint: 'The day you start walking. Training counts back from it.' },
      { label: 'Window opens', name: 'window_start', type: 'date', required: true },
      { label: 'Window closes', name: 'window_end', type: 'date', required: true },
      { label: 'Budget', name: 'budget_target', type: 'number', min: 0, step: 0.01 },
      { label: 'Currency', name: 'currency', required: true, maxlength: 3, hint: 'Three letters, such as USD' },
    ],
    onSubmit: async (data) => {
      const currency = data.currency.toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Currency needs three letters, such as USD.');
      if (data.window_end < data.window_start) throw new Error('The window must close after it opens.');
      if (data.planned_start && (data.planned_start < data.window_start || data.planned_start > data.window_end)) {
        throw new Error('The planned start is outside the window. Change the start, or widen the window.');
      }
      const saved = await repo.save('treks', { id: trek.id, ...data, currency });
      if (data.window_end !== trek.window_end) {
        const goal = await repo.first('goals', { key: 'ebc' });
        if (goal) await repo.save('goals', { id: goal.id, target_date: data.window_end });
      }
      if (hasPlan && trekStartOf(saved) !== trekStartOf(trek)) setTimeout(() => askRegenerateEbc(repo, 'The start date changed. '));
    },
  });
}

async function finishTrek(repo, goal, name) {
  const yes = await confirmDialog({
    title: 'Mark the trek complete?', message: `This completes the ${name} goal. Your plan, checklists and notes stay.`, confirmLabel: 'Mark trek complete',
  });
  if (yes) await attempt(() => repo.save('goals', { id: goal.id, status: 'done' }), 'Trek complete. You made it to Base Camp.');
}

export function trekCard(repo, { trek, goal, done, hasPlan, todayIso, saved }) {
  const start = trekStartOf(trek);
  const days = diffDays(todayIso, start);
  const lead = done ? stat({ label: 'Everest Base Camp', value: 'Done', large: true })
    : stat({
      label: trek.planned_start ? 'Planned start' : 'Start, not picked yet', value: days > 0 ? days : days === 0 ? 'Today' : 'Started',
      unit: days > 0 ? (days === 1 ? 'day to go' : 'days to go') : null,
      note: trek.planned_start ? formatDay(start, LONG_DATE) : `Training counts back from ${formatDay(start, LONG_DATE)}`, large: true,
    });
  const over = Number(trek.budget_target) > 0 && saved.currency === trek.currency;
  const gap = over ? Number(trek.budget_target) - saved.saved : null;
  return panel({ title: trek.name, class: 'col-5 race-card', actions: [{ label: 'Edit trek', icon: 'edit', onClick: () => openTrekForm(repo, trek, { hasPlan }) }] },
    lead,
    h('div', { class: 'stat-row' },
      stat({ label: 'Window', value: h('span', { class: 'ebc-window' }, `${formatDay(trek.window_start, SHORT_DATE)} – ${formatDay(trek.window_end, SHORT_DATE)}`), note: formatDay(trek.window_end, { year: 'numeric' }) }),
      stat({
        label: 'Budget', value: Number(trek.budget_target) > 0 ? formatMoney(trek.budget_target, trek.currency) : 'Not set',
        note: gap === null ? null : gap > 0 ? `${formatMoney(gap, trek.currency)} not saved yet` : 'Covered by savings',
      })),
    h('div', { class: 'btn-row' },
      hasPlan && !done && button({ label: 'Regenerate plan', icon: 'repeat', small: true, onClick: () => askRegenerateEbc(repo) }),
      goal && !done && button({ label: 'Mark trek complete', icon: 'flag', small: true, kind: days <= 0 ? 'primary' : 'ghost', onClick: () => finishTrek(repo, goal, trek.name) }),
      done && button({ label: 'Reopen goal', small: true, onClick: () => attempt(() => repo.save('goals', { id: goal.id, status: 'active' }), 'Everest goal reopened.') })));
}

export function notesPanel(repo, trek) {
  const edit = () => formModal({
    title: 'Trek notes', submitLabel: 'Save notes', wide: true, values: trek,
    fields: [{ label: 'Notes', name: 'notes', type: 'textarea', rows: 10, maxlength: 20000, placeholder: 'Agencies, quotes, itinerary, questions to ask' }],
    onSubmit: ({ notes }) => repo.save('treks', { id: trek.id, notes }),
  });
  return panel({ title: 'Notes', class: 'col-12', actions: [trek.notes && { label: 'Edit notes', icon: 'edit', onClick: edit }] },
    trek.notes ? h('p', { class: 'race-notes' }, trek.notes)
      : emptyState({ title: 'No notes yet', body: 'Keep agency quotes, itinerary ideas and questions in one place.', actionLabel: 'Write notes', onAction: edit }));
}
