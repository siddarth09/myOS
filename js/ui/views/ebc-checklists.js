/** Gear, permits and booking, altitude prep: one list at a time, all three totals always visible. */
import { h } from '../dom.js';
import { badge, button, emptyState, formModal, icon, panel, progressBar, toast } from '../components/index.js';
import { formatDay } from '../../util/dates.js';
import { SHORT_DATE } from './half-shared.js';
import { attempt } from '../live.js';

export const LISTS = { gear: 'Gear', permits_booking: 'Permits and booking', altitude_prep: 'Altitude prep' };

function openItemForm(repo, { item, list, count }) {
  formModal({
    title: item ? 'Edit item' : `Add to ${LISTS[list].toLowerCase()}`,
    submitLabel: item ? 'Save item' : 'Add item',
    values: item ?? { list },
    fields: [
      { label: 'Item', name: 'label', required: true, maxlength: 200, wide: true },
      { label: 'List', name: 'list', type: 'select', options: Object.entries(LISTS).map(([value, label]) => ({ value, label })) },
      { label: 'Due date', name: 'due_on', type: 'date' },
      { label: 'Notes', name: 'notes', type: 'textarea', rows: 2, maxlength: 2000 },
    ],
    onSubmit: (data) => repo.save('checklist_items', { ...(item ? { id: item.id } : { sort: count, done: false }), ...data }),
    onDelete: item && (async () => {
      await repo.remove('checklist_items', item.id);
      toast('Item deleted.', { actionLabel: 'Undo', onAction: () => attempt(() => repo.save('checklist_items', { id: item.id, deleted_at: null })) });
    }),
    deleteLabel: 'Delete item',
  });
}

function itemRow(repo, item, todayIso) {
  const overdue = !item.done && item.due_on && item.due_on < todayIso;
  const today = !item.done && item.due_on === todayIso;
  const box = h('input', {
    type: 'checkbox', checked: item.done, dataset: { key: `item-${item.id}` },
    on: { change: async () => { if (!await attempt(() => repo.save('checklist_items', { id: item.id, done: box.checked }))) box.checked = !box.checked; } },
  });
  return h('div', { class: 'ebc-item' },
    h('label', { class: 'check-row' }, box,
      h('span', { class: 'check-row-text' }, item.label, item.notes && h('span', { class: 'ebc-item-notes' }, item.notes)),
      item.due_on && (overdue || today ? badge(overdue ? `Overdue, ${formatDay(item.due_on, SHORT_DATE)}` : 'Due today', 'warn')
        : h('span', { class: 'check-row-meta' }, `Due ${formatDay(item.due_on, SHORT_DATE)}`))),
    h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `Edit ${item.label}`, on: { click: () => openItemForm(repo, { item }) } }, icon('edit', 18)));
}

/** @param {{ list: string }} ui which list is open, kept between redraws */
export function checklistPanel(repo, { items, todayIso }, ui, redraw) {
  const current = items.filter((i) => i.list === ui.list);
  const add = () => openItemForm(repo, { list: ui.list, count: Math.max(-1, ...current.map((i) => i.sort ?? 0)) + 1 });
  return panel({ title: 'Checklists', class: 'col-12' },
    h('div', { class: 'ebc-lists', role: 'group', 'aria-label': 'Choose a checklist' }, Object.entries(LISTS).map(([key, label]) => {
      const rows = items.filter((i) => i.list === key);
      const done = rows.filter((i) => i.done).length;
      return h('button', {
        type: 'button', class: 'ebc-list-tab', 'aria-pressed': String(key === ui.list), dataset: { key: `list-${key}` },
        on: { click: () => { ui.list = key; redraw(); } },
      }, progressBar({ value: done, max: rows.length || 1, color: rows.length && done === rows.length ? 'ok' : 'cyan', label, valueText: `${done} of ${rows.length}`, showLabel: true }));
    })),
    current.length ? h('div', { class: 'ebc-items' }, current.map((i) => itemRow(repo, i, todayIso)))
      : emptyState({ title: 'This list is empty', body: 'Add what you need to buy, book or learn before the trek.' }),
    h('div', null, button({ label: 'Add item', icon: 'plus', small: true, onClick: add })));
}
