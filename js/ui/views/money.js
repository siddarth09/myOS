/** Money: a month of income and spending, budgets, savings goals and CSV import (CLAUDE.md §7.8). */
import { h, mount } from '../dom.js';
import { barChart, button, emptyState, icon, moduleHeader, panel, progressBar, renderSealed, segmented, stat } from '../components/index.js';
import { isUnlocked } from '../../core/gate.js';
import { capStatus, monthSummary } from '../../core/money.js';
import { addMonths, endOfMonth, formatDay, isValidIso, startOfMonth } from '../../util/dates.js';
import { formatMoney, plural } from '../../util/format.js';
import { goalProgress } from '../goal-progress.js';
import { openSavingsGoalForm, savingsPanelById } from '../savings.js';
import { dayName, groupBy } from './habits-kit.js';
import { openCap, openCategories, openCategory, openTransaction } from './money-forms.js';
import { openImport } from './money-import.js';
import { live } from '../live.js';

const TABLES = ['transactions', 'categories', 'savings_goals', 'savings_contributions', 'settings', 'goals', 'offers', 'habits', 'habit_checks', 'meals'];
const TREND_MONTHS = 6;
const PAGE = 40;
const NONE = 'none';

const monthName = (iso, year = true) => formatDay(iso, { month: 'long', ...(year && { year: 'numeric' }) });

/** @param {HTMLElement} root @param {{params: {month?: string}, repo: object, navigate: Function}} ctx */
export async function render(root, { params, repo, navigate }) {
  const state = await repo.gateState();
  if (!isUnlocked('life_admin', state)) {
    renderSealed(root, 'life_admin', { goal: state.goals.find((g) => g.key === 'life_admin'), navigate });
    return undefined;
  }
  const asked = isValidIso(`${params.month}-01`) ? `${params.month}-01` : null;
  const ui = { month: asked ?? startOfMonth(repo.today()), kind: 'all', category: '', text: '', shown: PAGE };
  const savings = h('div', { class: 'savings-grid' });
  const search = h('input', { type: 'search', class: 'input', placeholder: 'Search notes', 'aria-label': 'Search notes, categories and accounts', on: { input: () => { ui.text = search.value.trim().toLowerCase(); ui.shown = PAGE; drawList(); } } });
  const list = h('div', { class: 'money-list' });
  let data = null;

  const inMonth = () => data.rows.filter((t) => t.date.startsWith(data.month.slice(0, 7)));
  const nameOf = (id) => data.categories.find((c) => c.id === id)?.name ?? null;
  const setMonth = (month) => { ui.month = month; ui.shown = PAGE; ui.category = ''; return view.reload(); };
  const logged = (row) => { if (row.date.slice(0, 7) !== ui.month.slice(0, 7)) setMonth(startOfMonth(row.date)); };
  const add = (kind) => openTransaction(repo, { kind, date: ui.month === startOfMonth(repo.today()) ? repo.today() : endOfMonth(ui.month), onSaved: logged });

  const view = await live(root, repo, { tables: TABLES, styles: ['money'], load, draw });
  return view.stop;

  async function load() {
    const [rows, categories, goals, contributions, progress, settings] = await Promise.all([
      repo.list('transactions', { from: addMonths(ui.month, 1 - TREND_MONTHS), to: endOfMonth(ui.month), orderBy: 'date', desc: true }),
      repo.list('categories', { orderBy: 'sort' }), repo.list('savings_goals', { orderBy: 'key' }), repo.list('savings_contributions'), goalProgress(repo, 'life_admin'), repo.settings()]);
    await drawSavings(goals);
    return { month: ui.month, rows, categories, goals, contributions, progress, cap: settings?.monthly_cap ?? null, today: repo.today() };
  }

  async function drawSavings(goals) {
    const panels = await Promise.all(goals.map((g) => savingsPanelById(repo, g.id)));
    const active = savings.contains(document.activeElement) ? document.activeElement.textContent : null;
    mount(savings, panels);
    if (active) [...savings.querySelectorAll('button')].find((b) => b.textContent === active)?.focus({ preventScroll: true });
  }

  function draw(next) {
    data = next;
    const { month, rows, categories, today, progress } = data;
    const summary = monthSummary(rows, categories, month);
    const current = startOfMonth(today);
    drawList();
    return [
      moduleHeader({
        title: 'Money', ring: { value: progress, label: 'Life admin progress' },
        subtitle: 'Log what you spend, keep each category inside its budget, and fund the bike and Everest.',
        actions: [{ label: 'Log expense', icon: 'plus', onClick: () => add('expense') }, { label: 'Log income', kind: 'ghost', onClick: () => add('income') },
          { label: 'Import CSV', kind: 'ghost', icon: 'upload', onClick: () => { openImport(repo, (date) => setMonth(startOfMonth(date))); } }],
      }),
      h('nav', { class: 'month-nav', 'aria-label': 'Month' },
        arrow('left', 'Previous month', () => setMonth(addMonths(month, -1))),
        h('h2', null, monthName(month)),
        arrow('right', 'Next month', () => setMonth(addMonths(month, 1)), month >= current),
        month !== current && button({ label: 'This month', small: true, onClick: () => setMonth(current) })),
      h('div', { class: 'grid-12' },
        h('div', { class: 'col-5' }, monthPanel(summary)),
        h('div', { class: 'col-7' }, budgets(summary))),
      h('section', { class: 'stack', 'aria-labelledby': 'money-savings' }, h('div', { class: 'split' }, h('h2', { id: 'money-savings' }, 'Savings goals'),
        button({ label: 'New savings goal', icon: 'plus', small: true, onClick: () => { openSavingsGoalForm(repo); } })), savings),
      panel({ title: 'Transactions', class: 'panel--flat' }, filters(), list),
    ];
  }

  function arrow(name, label, onClick, disabled = false) {
    return h('button', { type: 'button', class: 'btn btn--ghost btn--icon', 'aria-label': label, disabled, on: { click: onClick } }, icon(name));
  }

  function monthPanel({ income, expense, net, byCategory }) {
    const budgeted = byCategory.filter((c) => c.budget > 0);
    const left = budgeted.reduce((sum, c) => sum + c.budget - c.spent, 0);
    const months = Array.from({ length: TREND_MONTHS }, (_, i) => addMonths(data.month, i + 1 - TREND_MONTHS));
    const totals = months.map((m) => monthSummary(data.rows, data.categories, m));
    const cap = capStatus({ cap: data.cap, expense, byCategory });
    return panel({},
      cap ? capMeter(cap, expense) : stat({ label: 'Spent', value: formatMoney(expense), large: true, note: budgeted.length ? (left >= 0 ? `${formatMoney(left)} left across your budgets` : `${formatMoney(-left)} over your budgets`) : 'No budgets set yet' }),
      h('div', { class: 'stat-row' }, stat({ label: 'Income', value: formatMoney(income) }), stat({ label: 'Net', value: net < 0 ? `−${formatMoney(-net)}` : formatMoney(net) })),
      totals.some((t) => t.income || t.expense) && barChart({
        label: `Income and spending, ${TREND_MONTHS} months to ${monthName(data.month)}`, height: 180, format: (v) => formatMoney(v),
        labels: months.map((m) => formatDay(m, { month: 'short' })),
        series: [{ name: 'Income', values: totals.map((t) => t.income), color: 'muted' }, { name: 'Spending', values: totals.map((t) => t.expense), color: 'cyan' }],
      }));
  }

  /** The month against its cap: spent, what is left, and whether the budgets still fit under it. */
  function capMeter(cap, expense) {
    const over = cap.left < 0;
    const forecast = data.month === startOfMonth(data.today) && !over && cap.budgeted > 0
      && (cap.onTrackFor > cap.cap
        ? h('p', { class: 'small text-due' }, `If you use up every budget, this month ends at ${formatMoney(cap.onTrackFor)}, ${formatMoney(cap.onTrackFor - cap.cap)} over your cap.`)
        : h('p', { class: 'small muted' }, `Your budgets fit: used up, this month ends at ${formatMoney(cap.onTrackFor)}, ${formatMoney(cap.cap - cap.onTrackFor)} under your cap.`));
    return h('div', { class: 'stack stack--sm' },
      stat({ label: 'Spent', value: formatMoney(expense), large: true, note: over ? `${formatMoney(-cap.left)} over your ${formatMoney(cap.cap)} cap` : `${formatMoney(cap.left)} left of ${formatMoney(cap.cap)}` }),
      progressBar({ value: Math.min(expense, cap.cap), max: cap.cap, color: over ? 'warn' : 'cyan', label: 'Monthly cap', valueText: `${cap.pct}% used` }),
      forecast);
  }

  /** Budgeted categories as meters; the others as a share of all spending. */
  function budgets({ byCategory, expense }) {
    const planned = byCategory.filter((c) => c.budget > 0).sort((a, b) => b.pct - a.pct);
    const loose = byCategory.filter((c) => !(c.budget > 0) && c.spent > 0).sort((a, b) => b.spent - a.spent);
    const filter = (id) => { ui.category = id ?? NONE; ui.kind = 'expense'; ui.shown = PAGE; view.redraw(); list.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
    const line = (c, meta, bar) => h('li', null, h('button', { type: 'button', class: 'cat-row', 'aria-label': `${c.category.name}: ${meta}. Show these transactions`, on: { click: () => filter(c.category.id) } },
      h('span', { class: 'cat-head' }, h('span', { class: 'row-title' }, c.category.name), h('span', { class: ['small', 'num', c.pct > 100 ? 'text-due' : 'muted'] }, meta)), bar));
    return panel({ title: 'By category', actions: [{ label: data.cap ? 'Change cap' : 'Set monthly cap', onClick: () => { openCap(repo); } }, { label: 'Categories and budgets', onClick: () => { openCategories(repo); } }] },
      planned.length > 0 && h('ul', { class: 'cat-list' }, planned.map((c) => line(c,
        c.spent > c.budget ? `${formatMoney(c.spent)}, ${formatMoney(c.spent - c.budget)} over` : `${formatMoney(c.spent)} of ${formatMoney(c.budget)}`,
        progressBar({ value: c.spent, max: c.budget, color: c.pct > 100 ? 'warn' : 'cyan', label: `${c.category.name} budget`, valueText: `${c.pct}% used` })))),
      loose.length > 0 && h('div', { class: 'stack stack--sm' }, planned.length > 0 && h('h3', { class: 'cat-sub' }, 'Without a budget'),
        h('ul', { class: 'cat-list' }, loose.map((c) => line(c, `${formatMoney(c.spent)}, ${Math.round((c.spent / expense) * 100)}%`,
          h('span', { class: 'cat-bar', 'aria-hidden': 'true' }, h('span', { style: { width: `${(c.spent / expense) * 100}%` } })))))),
      !planned.length && !loose.length && emptyState({ title: `Nothing spent in ${monthName(data.month, false)}`, body: 'Log an expense, or set a monthly budget for the categories you want to keep an eye on.', actionLabel: 'Set budgets', onAction: () => openCategories(repo) }),
      !planned.length && loose.length > 0 && loose[0].category.id && h('p', { class: 'muted small' }, `${loose[0].category.name} is your largest category. `,
        h('button', { type: 'button', class: 'link-button', on: { click: () => openCategory(repo, { category: loose[0].category }) } }, 'Give it a budget')));
  }

  function filters() {
    const select = h('select', { class: 'input', 'aria-label': 'Filter by category', on: { change: () => { ui.category = select.value; ui.shown = PAGE; drawList(); } } },
      h('option', { value: '' }, 'All categories'), h('option', { value: NONE }, 'Uncategorized'),
      data.categories.filter((c) => ui.kind === 'all' || c.kind === ui.kind).map((c) => h('option', { value: c.id }, c.kind === 'income' && ui.kind === 'all' ? `${c.name} (income)` : c.name)));
    select.value = ui.category;
    if (select.selectedIndex < 0) { ui.category = ''; select.value = ''; drawList(); }
    return h('div', { class: 'money-filters' },
      segmented({ label: 'Type', value: ui.kind, options: [{ value: 'all', label: 'All' }, { value: 'expense', label: 'Spending' }, { value: 'income', label: 'Income' }], name: 'money-kind',
        onChange: (v) => { ui.kind = v; ui.shown = PAGE; view.redraw(); } }), select, search);
  }

  function drawList() {
    const all = inMonth();
    const known = new Set(data.categories.map((c) => c.id));
    const rows = all.filter((t) => (ui.kind === 'all' || t.kind === ui.kind)
      && (!ui.category || (ui.category === NONE ? !known.has(t.category_id) : t.category_id === ui.category))
      && (!ui.text || [t.note, t.account, nameOf(t.category_id), String(t.amount)].some((s) => s?.toLowerCase().includes(ui.text))));
    if (!all.length) {
      mount(list, emptyState({ title: `No transactions in ${monthName(data.month)}`, body: 'Log one by hand, or import a CSV from your bank.', actionLabel: 'Log expense', onAction: () => add('expense') }));
      return;
    }
    if (!rows.length) {
      mount(list, emptyState({ title: 'No match', body: 'No transaction this month fits these filters.', actionLabel: 'Clear filters', onAction: () => { Object.assign(ui, { kind: 'all', category: '', text: '' }); search.value = ''; view.redraw(); } }));
      return;
    }
    const days = groupBy(rows.slice(0, ui.shown), (t) => t.date);
    const signed = rows.reduce((sum, t) => sum + (t.kind === 'income' ? 1 : -1) * Number(t.amount), 0);
    mount(list,
      h('p', { class: 'muted small', role: 'status' }, `${plural(rows.length, 'transaction')}, ${formatMoney(Math.abs(signed))} ${signed < 0 ? 'out' : 'in'} overall`),
      [...days].map(([date, items]) => h('section', { class: 'money-day' }, h('h3', null, dayName(date, data.today)), h('ul', null, items.map(transactionRow)))),
      rows.length > ui.shown && button({ label: `Show ${Math.min(PAGE, rows.length - ui.shown)} more`, onClick: () => { ui.shown += PAGE; drawList(); } }));
  }

  function transactionRow(t) {
    const category = nameOf(t.category_id) ?? 'Uncategorized';
    const title = t.note || category;
    return h('li', null, h('button', { type: 'button', class: 'txn', 'aria-label': `Edit ${title}, ${formatMoney(t.amount)} ${t.kind}`, on: { click: () => openTransaction(repo, { row: t, onSaved: logged }) } },
      h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, title), h('span', { class: 'row-meta' }, [t.note && category, t.account].filter(Boolean).join(', '))),
      h('span', { class: 'row-value' }, `${t.kind === 'income' ? '+' : ''}${formatMoney(t.amount)}`), icon('right', 16)));
  }
}
