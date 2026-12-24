import { addMonths, isValidIso } from '../util/dates.js';

const cents = (n) => Math.round(n * 100) / 100;

/**
 * Totals for a month and spending per expense category. Spending without a live category
 * is grouped under a category whose id is null.
 * @param {object[]} transactions @param {object[]} categories @param {string} monthIso 'YYYY-MM' or any day in it
 */
export function monthSummary(transactions, categories, monthIso) {
  const month = monthIso.slice(0, 7);
  const rows = transactions.filter((t) => !t.deleted_at && t.date?.startsWith(month));
  const sum = (list) => cents(list.reduce((total, t) => total + Number(t.amount || 0), 0));
  const expenses = rows.filter((t) => t.kind === 'expense');
  const income = sum(rows.filter((t) => t.kind === 'income'));
  const expense = sum(expenses);

  const cats = categories.filter((c) => !c.deleted_at && c.kind === 'expense')
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const known = new Set(cats.map((c) => c.id));
  const byCategory = cats.map((category) => {
    const spent = sum(expenses.filter((t) => t.category_id === category.id));
    const budget = category.monthly_budget == null ? null : Number(category.monthly_budget);
    return { category, spent, budget, pct: budget > 0 ? Math.round((spent / budget) * 100) : null };
  });
  const loose = sum(expenses.filter((t) => !known.has(t.category_id)));
  if (loose > 0) {
    byCategory.push({ category: { id: null, name: 'Uncategorized', kind: 'expense' }, spent: loose, budget: null, pct: null });
  }
  return { income, expense, net: cents(income - expense), byCategory };
}

/**
 * Where a month stands against the overall cap. Null when there is no cap.
 * @param {{ cap: number|null, expense: number, byCategory: { spent: number, budget: number|null }[] }} o
 * @returns {{ cap: number, left: number, pct: number, budgeted: number, spare: number, onTrackFor: number } | null}
 *   spare: cap minus all budgets. onTrackFor: month total if every budget is used up from here, overspending kept.
 */
export function capStatus({ cap, expense, byCategory }) {
  if (!(Number(cap) > 0)) return null;
  const budgets = byCategory.filter((c) => c.budget > 0);
  const budgeted = cents(budgets.reduce((total, c) => total + c.budget, 0));
  const unspent = budgets.reduce((total, c) => total + Math.max(0, c.budget - c.spent), 0);
  return {
    cap: Number(cap), left: cents(cap - expense), pct: Math.round((expense / cap) * 100), budgeted,
    spare: cents(cap - budgeted), onTrackFor: cents(expense + unspent),
  };
}

/** When a savings goal completes at a steady monthly contribution; nulls when it never does or has no target. */
export function projectSavings({ target, saved, monthly, fromIso }) {
  if (!(Number(target) > 0)) return { completeOn: null, months: null };
  const inCents = (n) => Math.round((Number(n) || 0) * 100);
  const remaining = inCents(target) - inCents(saved);
  if (remaining <= 0) return { completeOn: fromIso, months: 0 };
  if (inCents(monthly) <= 0) return { completeOn: null, months: null };
  const months = Math.ceil(remaining / inCents(monthly));
  return { completeOn: months <= 1200 ? addMonths(fromIso, months) : null, months };
}

const HEADERS = {
  date: ['date', 'transaction date', 'posted date', 'posting date'],
  amount: ['amount', 'amount (usd)', 'value'],
  category: ['category', 'type of spend'],
  note: ['note', 'notes', 'description', 'memo', 'details', 'payee', 'merchant'],
};
const DEFAULT_COLUMNS = ['date', 'amount', 'category', 'note'];

/** Splits CSV text into records, tracking the line each starts on. An unclosed quote costs only its own line. */
function readRecords(text) {
  const records = [];
  let pos = 0;
  let line = 1;
  while (pos < text.length) {
    const start = pos;
    const fields = [];
    let field = '';
    let quoted = false;
    let newlines = 0;
    let done = false;
    while (!done) {
      const ch = text[pos];
      if (ch === undefined) {
        done = true;
      } else if (quoted) {
        if (ch === '"' && text[pos + 1] === '"') { field += '"'; pos++; }
        else if (ch === '"') quoted = false;
        else { field += ch; if (ch === '\n') newlines++; }
      } else if (ch === '"' && field.trim() === '') { quoted = true; field = ''; }
      else if (ch === ',') { fields.push(field.trim()); field = ''; }
      else if (ch === '\n') { newlines++; done = true; }
      else field += ch;
      pos++;
    }
    fields.push(field.trim());
    if (quoted) {
      const end = text.indexOf('\n', start);
      records.push({ line, fields: [], error: 'Quote is never closed' });
      pos = end < 0 ? text.length : end + 1;
      line++;
    } else {
      records.push({ line, fields });
      line += newlines;
    }
  }
  return records.filter((r) => r.error || r.fields.some((f) => f !== ''));
}

function parseAmount(raw) {
  let s = raw.replace(/[\u2212\u2013]/g, '-').replace(/\s/g, '');
  const parens = /^\((.*)\)$/.exec(s);
  if (parens) s = parens[1];
  const match = /^([+-]?)[$£€₹]?([+-]?)((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d*)?|\.\d+)(-?)$/.exec(s);
  if (!match) return null;
  const negative = Boolean(parens) || [match[1], match[2], match[4]].includes('-');
  const value = cents(Number(match[3].replaceAll(',', '')));
  return negative ? -value : value;
}

function parseDate(raw) {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(raw);
  const iso = us
    ? `${us[3].padStart(4, '20')}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`
    : raw.replace(/T.*$/, '');
  return isValidIso(iso) ? iso : null;
}

function findColumns(fields) {
  const names = fields.map((f) => f.toLowerCase());
  const columns = {};
  for (const [key, aliases] of Object.entries(HEADERS)) {
    const hit = aliases.find((a) => names.includes(a));
    columns[key] = hit === undefined ? -1 : names.indexOf(hit);
  }
  return columns;
}

/**
 * Bank CSV with a header in any column order, or no header and date, amount, category, note.
 * Negative or parenthesised amounts are expenses; `amount` comes back positive.
 */
export function parseCsv(text) {
  const records = readRecords(String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const rows = [];
  const errors = [];
  if (!records.length) return { rows, errors };

  let columns = Object.fromEntries(DEFAULT_COLUMNS.map((name, i) => [name, i]));
  let width = DEFAULT_COLUMNS.length;
  const first = records[0];
  if (!first.error && !first.fields.some((f) => parseDate(f))) {
    const found = findColumns(first.fields);
    const looksLikeHeader = first.fields.every((f) => parseAmount(f) === null);
    if (found.date >= 0 && found.amount >= 0) {
      columns = found;
      width = first.fields.length;
      records.shift();
    } else if (looksLikeHeader) {
      return { rows, errors: [{ line: first.line, message: 'The header needs a date column and an amount column' }] };
    }
  }

  for (const { line, fields, error } of records) {
    const get = (key) => fields[columns[key]] ?? '';
    const fail = (message) => errors.push({ line, message });
    if (error) { fail(error); continue; }
    if (fields.slice(width).some((f) => f !== '')) {
      fail(`Found ${fields.length} columns, expected ${width}. Put quotes around values that contain commas`);
      continue;
    }
    const date = parseDate(get('date'));
    const amount = parseAmount(get('amount'));
    if (!date) fail(`Date "${get('date')}" is not M/D/YYYY or YYYY-MM-DD`);
    else if (amount === null) fail(`Amount "${get('amount')}" is not a number`);
    else if (amount === 0) fail('Amount is zero');
    else {
      rows.push({
        date, amount: Math.abs(amount), kind: amount < 0 ? 'expense' : 'income',
        category: get('category'), note: get('note'),
      });
    }
  }
  return { rows, errors };
}
