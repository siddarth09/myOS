/** Dialogs for transactions, categories and budgets. */
import { h, mount } from '../dom.js';
import { button, dataRow, emptyState, formModal, openModal, toast } from '../components/index.js';
import { monthSummary } from '../../core/money.js';
import { endOfMonth, startOfMonth } from '../../util/dates.js';
import { formatMoney } from '../../util/format.js';
import { attempt } from '../live.js';

/** Add or edit a transaction. Switching between expense and income swaps the category list. */
export async function openTransaction(repo, { row, kind = 'expense', date, onSaved } = {}) {
  const categories = await repo.list('categories', { orderBy: 'sort' });
  const start = row?.kind ?? kind;
  const choices = (k) => [{ value: '', label: 'No category' }, ...categories.filter((c) => c.kind === k).map((c) => ({ value: c.id, label: c.name }))];
  const { form } = formModal({
    title: row ? 'Edit transaction' : start === 'income' ? 'Log income' : 'Log expense',
    submitLabel: row ? 'Save changes' : start === 'income' ? 'Log income' : 'Log expense',
    values: row ?? { kind: start, date: date ?? repo.today() },
    fields: [
      { label: 'Amount', name: 'amount', type: 'number', min: 0.01, step: 0.01, required: true, suffix: 'USD' },
      { label: 'Date', name: 'date', type: 'date', required: true },
      { label: 'Type', name: 'kind', type: 'select', required: true, options: [{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }] },
      { label: 'Category', name: 'category_id', type: 'select', options: choices(start) },
      { label: 'Note', name: 'note', maxlength: 200, placeholder: 'Where or what for' },
      { label: 'Account', name: 'account', maxlength: 60, placeholder: 'Card, cash' },
    ],
    onSubmit: async (data) => {
      const saved = await repo.save('transactions', { ...(row && { id: row.id }), ...data });
      if (!row) toast(`${data.kind === 'income' ? 'Income' : 'Expense'} logged: ${formatMoney(data.amount)}.${data.kind === 'expense' ? await capLeft(repo, data.date) : ''}`, { kind: 'ok' });
      onSaved?.(saved);
    },
    onDelete: row && (() => repo.remove('transactions', row.id)),
    deleteLabel: 'Delete transaction',
  });
  form.elements.kind.addEventListener('change', (e) => {
    const select = form.elements.category_id;
    mount(select, choices(e.target.value).map((o) => h('option', { value: o.value }, o.label)));
    select.value = '';
  });
}

/** The most to spend in a month, across every category. */
export async function openCap(repo) {
  const settings = await repo.settings();
  formModal({
    title: 'Monthly cap', submitLabel: 'Save cap', values: { monthly_cap: settings?.monthly_cap },
    fields: [{ label: 'Most to spend in a month', name: 'monthly_cap', type: 'number', min: 0, step: 0.01, suffix: 'USD', wide: true, hint: 'Counts all spending, with or without a category budget. Leave empty for no cap.' }],
    onSubmit: (data) => repo.updateSettings({ monthly_cap: data.monthly_cap || null }),
  });
}

/** What a new expense leaves under this month's cap, as a sentence. Empty without a cap or for another month. */
async function capLeft(repo, date) {
  const today = repo.today();
  const cap = (await repo.settings())?.monthly_cap;
  if (!(cap > 0) || date.slice(0, 7) !== today.slice(0, 7)) return '';
  const { expense } = monthSummary(await repo.list('transactions', { from: startOfMonth(today), to: endOfMonth(today) }), [], today);
  return expense > cap ? ` ${formatMoney(expense - cap)} over your cap this month.` : ` ${formatMoney(cap - expense)} left this month.`;
}

/** Add or edit a category and its monthly budget. */
export function openCategory(repo, { category, kind = 'expense', nextSort = 0, onSaved } = {}) {
  const spending = (category?.kind ?? kind) === 'expense';
  return formModal({
    title: category ? `Edit ${category.name}` : 'New category',
    submitLabel: 'Save category',
    values: category ?? { kind },
    fields: [
      { label: 'Name', name: 'name', required: true, maxlength: 60, wide: true },
      !category && { label: 'Type', name: 'kind', type: 'select', required: true, options: [{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }] },
      spending && { label: 'Monthly budget', name: 'monthly_budget', type: 'number', min: 0, step: 0.01, suffix: 'USD', hint: 'Leave empty for no budget', wide: Boolean(category) },
    ],
    onSubmit: async (data) => {
      const target = category?.kind ?? data.kind;
      const taken = (await repo.list('categories')).some((c) => c.id !== category?.id && c.kind === target && c.name.toLowerCase() === data.name.toLowerCase());
      if (taken) throw new Error(`There is already a category called ${data.name}.`);
      if (target === 'income') data.monthly_budget = null;
      await repo.save('categories', { ...(category ? { id: category.id } : { sort: nextSort }), ...data });
      await onSaved?.();
    },
    onDelete: category && (async () => { await repo.remove('categories', category.id); await onSaved?.(); }),
    deleteLabel: 'Delete category',
    deleteMessage: 'Its transactions stay and become uncategorized.',
  });
}

/** Every category in one list, spending first. */
export function openCategories(repo) {
  const body = h('div', { class: 'stack stack--lg' });
  let sort = 0;
  const draw = async () => {
    const all = await repo.list('categories', { orderBy: 'sort' });
    sort = Math.max(0, ...all.map((c) => c.sort ?? 0)) + 1;
    mount(body, [['expense', 'Spending'], ['income', 'Income']].map(([kind, title]) => {
      const rows = all.filter((c) => c.kind === kind);
      return h('section', null, h('h3', null, title), rows.length
        ? h('div', { class: 'rows' }, rows.map((c) => dataRow({
          title: c.name, meta: kind === 'expense' && (c.monthly_budget === null || c.monthly_budget === undefined) ? 'No budget' : null,
          value: kind === 'expense' && c.monthly_budget > 0 ? `${formatMoney(c.monthly_budget)} a month` : null,
          onEdit: () => openCategory(repo, { category: c, onSaved: draw }),
        })))
        : emptyState({ body: `No ${title.toLowerCase()} categories. Add one below.` }));
    }));
  };
  attempt(draw);
  openModal({ title: 'Categories and budgets', body, actions: [button({ label: 'Add category', icon: 'plus', kind: 'primary', onClick: () => { openCategory(repo, { nextSort: sort, onSaved: draw }); } })] });
}
