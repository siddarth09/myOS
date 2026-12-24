/** Savings goals: the panel shared by Bike, Everest and Money. */
import { h, mount } from './dom.js';
import { button, confirmDialog, dataRow, emptyState, formModal, openModal, panel, progressBar, stat, toast } from './components/index.js';
import { isUnlocked } from '../core/gate.js';
import { projectSavings } from '../core/money.js';
import { formatDay } from '../util/dates.js';
import { formatMoney } from '../util/format.js';

const LONG_DATE = { month: 'short', day: 'numeric', year: 'numeric' };
const GATED_KEYS = ['bike', 'ebc'];

const sum = (rows) => Math.round(rows.reduce((t, r) => t + (Number(r.amount) || 0), 0) * 100) / 100;

async function load(repo, where) {
  const goal = await repo.first('savings_goals', where);
  if (!goal) return { goal: null, rows: [], saved: 0, target: null, currency: 'USD', open: true };
  const [rows, state] = await Promise.all([
    repo.list('savings_contributions', { where: { savings_goal_id: goal.id }, orderBy: 'date', desc: true }), repo.gateState()]);
  return {
    goal, rows, saved: sum(rows), target: goal.target_amount ?? null, currency: goal.currency ?? 'USD',
    open: !GATED_KEYS.includes(goal.key) || isUnlocked(goal.key, state),
  };
}

/** @param {object} repo @param {'bike'|'ebc'|string} key */
export async function savedAmount(repo, key) {
  const { saved, target, currency, goal } = await load(repo, { key });
  return { saved, target, currency, goal };
}

/** Create or edit a savings goal. Bike and Everest can be changed but not deleted: their modules need them. */
export function openSavingsGoalForm(repo, goal, onSaved) {
  const seeded = GATED_KEYS.includes(goal?.key);
  return formModal({
    title: goal ? `Edit ${goal.title}` : 'New savings goal',
    values: goal ?? { currency: 'USD' },
    submitLabel: 'Save goal',
    fields: [
      { label: 'What is it for?', name: 'title', required: true, maxlength: 80, wide: true },
      { label: 'Target', name: 'target_amount', type: 'number', min: 0, step: '0.01' },
      { label: 'Currency', name: 'currency', required: true, maxlength: 3, hint: 'Three letters, such as USD' },
      { label: 'Monthly contribution', name: 'monthly_contribution', type: 'number', min: 0, step: '0.01', hint: 'Used to project the finish date' },
      { label: 'Start saving on', name: 'start_funding_on', type: 'date', hint: seeded ? 'Set to your first payday when you confirm an offer' : undefined },
    ],
    onSubmit: async (data) => {
      const currency = (data.currency ?? '').toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Currency needs three letters, such as USD.');
      await repo.save('savings_goals', { ...(goal && { id: goal.id }), ...data, currency });
      await onSaved?.();
    },
    onDelete: goal && !seeded ? async () => { await repo.remove('savings_goals', goal.id); await onSaved?.(); } : undefined,
    deleteLabel: 'Delete goal',
    deleteMessage: 'This also removes every contribution logged to it.',
  });
}

function openContributionForm(repo, goal, row, onSaved) {
  return formModal({
    title: row ? 'Edit contribution' : `Add to ${goal.title}`,
    values: row ?? { date: repo.today(), amount: goal.monthly_contribution },
    submitLabel: row ? 'Save contribution' : 'Add contribution',
    fields: [
      { label: `Amount (${goal.currency})`, name: 'amount', type: 'number', step: '0.01', required: true, inputmode: 'text', hint: 'Use a minus sign to take money out' },
      { label: 'Date', name: 'date', type: 'date', required: true },
      { label: 'Note', name: 'note', maxlength: 200, wide: true },
    ],
    onSubmit: async (data) => {
      if (!data.amount) throw new Error('Enter an amount other than zero.');
      await repo.save('savings_contributions', { ...(row && { id: row.id }), savings_goal_id: goal.id, ...data });
      await onSaved?.();
    },
    onDelete: row && (async () => { await repo.remove('savings_contributions', row.id); await onSaved?.(); }),
    deleteLabel: 'Delete contribution',
  });
}

function openHistory(repo, goalId, onChange) {
  const list = h('div', { class: 'stack' });
  const draw = async () => {
    const { goal, rows, currency } = await load(repo, { id: goalId });
    mount(list, rows.length
      ? h('ul', { class: 'rows' }, rows.map((row) => dataRow({
        title: formatMoney(row.amount, currency),
        meta: [formatDay(row.date, LONG_DATE), row.note].filter(Boolean).join(', '),
        onEdit: () => openContributionForm(repo, goal, row, changed),
        onDelete: async () => {
          if (!await confirmDialog({ title: 'Delete contribution?', message: `${formatMoney(row.amount, currency)} on ${formatDay(row.date, LONG_DATE)}.`, confirmLabel: 'Delete contribution', danger: true })) return;
          await repo.remove('savings_contributions', row.id);
          toast('Contribution deleted.', { kind: 'ok' });
          await changed();
        },
      })))
      : emptyState({ title: 'No contributions yet', body: 'Close this and choose Add contribution.' }));
  };
  const changed = async () => { await Promise.all([draw(), onChange()]); };
  draw();
  openModal({ title: 'Contributions', body: list });
}

/** When it will be paid for, or what is missing to say so. */
function outlook({ goal, saved, target }, todayIso) {
  if (!(Number(target) > 0)) return 'Set a target to see your progress and a finish date.';
  if (saved >= target) return 'Target reached.';
  const starts = goal.start_funding_on > todayIso ? goal.start_funding_on : null;
  const { completeOn } = projectSavings({ target, saved, monthly: goal.monthly_contribution, fromIso: starts ?? todayIso });
  const from = starts ? `Funding starts ${formatDay(starts, LONG_DATE)}. ` : '';
  if (!completeOn) return `${from}Add a monthly contribution to project a finish date.`;
  return `${from}At ${formatMoney(goal.monthly_contribution, goal.currency)} a month you reach it by ${formatDay(completeOn, { month: 'long', year: 'numeric' })}.`;
}

function content(repo, data, refresh) {
  const { goal, rows, saved, target, currency, open } = data;
  const hasTarget = Number(target) > 0;
  const main = [
    open && button({ label: 'Add contribution', icon: 'plus', kind: hasTarget ? 'primary' : 'ghost', small: true, onClick: () => { openContributionForm(repo, goal, null, refresh); } }),
    button({ label: hasTarget ? 'Edit goal' : 'Set target', kind: hasTarget ? 'ghost' : 'primary', small: true, onClick: () => { openSavingsGoalForm(repo, goal, refresh); } }),
  ];
  if (!hasTarget) main.reverse(); // the next step comes first
  return [
    h('div', { class: 'stat-row' },
      stat({ label: 'Saved', value: formatMoney(saved, currency), note: hasTarget ? `of ${formatMoney(target, currency)}` : 'No target set' }),
      hasTarget && saved < target && stat({ label: 'Still to go', value: formatMoney(target - saved, currency) })),
    hasTarget && progressBar({ value: saved, max: target, color: saved >= target ? 'ok' : 'cyan', label: `${goal.title} savings`, valueText: `${formatMoney(saved, currency)} of ${formatMoney(target, currency)}` }),
    h('p', { class: 'muted small' }, outlook(data, repo.today())),
    h('div', { class: 'btn-row' },
      main,
      rows.length > 0 && button({ label: `History (${rows.length})`, small: true, onClick: () => { openHistory(repo, goal.id, refresh); } })),
    !open && h('p', { class: 'muted small' }, 'Contributions open with your offer. You can set the target now.'),
  ];
}

async function goalPanel(repo, where, { title } = {}) {
  const box = h('div', { class: 'stack' });
  const heading = h('span', null, title ?? 'Savings');
  const refresh = async () => {
    const data = await load(repo, where);
    if (!data.goal) {
      mount(box, emptyState({ title: 'This savings goal is missing', body: 'It may still be syncing. Check the sync status in the header.' }));
      return;
    }
    heading.textContent = title ?? data.goal.title;
    mount(box, content(repo, data, refresh));
  };
  await refresh();
  const el = panel({ title: heading }, box);
  el.classList.add('savings-panel');
  return el;
}

/**
 * The savings panel for a module. It redraws itself after its own edits; views re-render it on sync.
 * @param {object} repo @param {'bike'|'ebc'} key @returns {Promise<HTMLElement>}
 */
export const savingsPanel = (repo, key) => goalPanel(repo, { key }, { title: 'Savings' });

/** The same panel for any savings goal, titled with its name. @param {string} id */
export const savingsPanelById = (repo, id) => goalPanel(repo, { id });
