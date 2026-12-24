/** Matching a bank export against what is already logged. No DOM. */

const words = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const base = (r) => `${r.date}|${Number(r.amount).toFixed(2)}|${r.kind}`;
const exact = (r) => `${base(r)}|${words(r.note)}`;

function tally(rows, keyOf) {
  const counts = new Map();
  for (const r of rows) counts.set(keyOf(r), (counts.get(keyOf(r)) ?? 0) + 1);
  return counts;
}
const take = (counts, key) => {
  const n = counts.get(key) ?? 0;
  if (n > 0) counts.set(key, n - 1);
  return n > 0;
};

/**
 * Mark each row 'duplicate' (same day, amount and note as a stored entry), 'possible' (same day and
 * amount, other note) or 'new'. Each stored entry accounts for one row only, so two identical
 * coffees in the file are one duplicate when just one of them is logged.
 */
export function markDuplicates(rows, existing) {
  const same = tally(existing, exact);
  const alike = tally(existing, base);
  const marks = rows.map((r) => (take(same, exact(r)) ? (take(alike, base(r)), 'duplicate') : null));
  return rows.map((r, i) => ({ ...r, match: marks[i] ?? (take(alike, base(r)) ? 'possible' : 'new') }));
}

/** Swap income and expense, for banks that write spending as a positive number. */
export const flipKinds = (rows) => rows.map((r) => ({ ...r, kind: r.kind === 'expense' ? 'income' : 'expense' }));

/**
 * The category names in a file, with the category each one starts on.
 * @returns {Array<{key: string, kind: string, name: string, count: number, categoryId: string|null}>} blank names first
 */
export function categoryNames(rows, categories) {
  const found = new Map();
  for (const r of rows) {
    const key = mapKey(r);
    const entry = found.get(key) ?? {
      key, kind: r.kind, name: r.category, count: 0,
      categoryId: categories.find((c) => c.kind === r.kind && words(c.name) === words(r.category))?.id ?? null,
    };
    entry.count++;
    found.set(key, entry);
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

export const mapKey = (r) => `${r.kind}|${words(r.category)}`;
