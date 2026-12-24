/** Shared by Fitness, Mind and Habits: long lists, deletes, day names, heatmaps. */
import { h, nextId } from '../dom.js';
import { attempt } from '../live.js';
import { button, confirmDialog, dataRow } from '../components/index.js';
import { addDays, endOfWeek, formatDay, rangeDays, startOfWeek } from '../../util/dates.js';

/** Ask, then delete. */
export async function askDelete(repo, table, row, what, message = 'This removes it from every device.') {
  if (!await confirmDialog({ title: `Delete ${what}?`, message, confirmLabel: 'Delete', danger: true })) return;
  await attempt(() => repo.remove(table, row.id));
}

/**
 * A .rows list that starts short.
 * @param {{rows: object[], toRow: (row: object) => object, state: object, key: string, step?: number, redraw: () => void}} o
 *   state[key] holds how many are shown, so it survives redraws
 */
export function rowList({ rows, toRow, state, key, step = 5, redraw }) {
  const shown = state[key] ?? step;
  const rest = rows.length - shown;
  return h('div', { class: 'stack stack--sm' },
    h('div', { class: 'rows' }, rows.slice(0, shown).map((row) => dataRow(toRow(row)))),
    rest > 0 && h('div', null, button({ label: `Show ${Math.min(rest, 20)} more`, small: true, onClick: () => { state[key] = shown + 20; redraw(); } })));
}

/** 'Today', 'Yesterday', or the date; the year is added when it is not this one. */
export function dayName(iso, todayIso) {
  if (iso === todayIso) return 'Today';
  if (iso === addDays(todayIso, -1)) return 'Yesterday';
  const year = iso.slice(0, 4) !== todayIso.slice(0, 4) ? { year: 'numeric' } : {};
  return formatDay(iso, { weekday: 'short', month: 'short', day: 'numeric', ...year });
}

/** dayName for the middle of a sentence: 'today', but still 'Tue, Dec 22'. */
export const dayInText = (iso, todayIso) => dayName(iso, todayIso).replace(/^(Today|Yesterday)$/, (s) => s.toLowerCase());

/** Mondays of the last n weeks, oldest first. */
export const lastWeeks = (todayIso, n) => Array.from({ length: n }, (_, i) => addDays(startOfWeek(todayIso), -7 * (n - 1 - i)));

/** 'Dec 22' */
export const shortDay = (iso) => formatDay(iso, { month: 'short', day: 'numeric' });

/**
 * Calendar heatmap, one column per week.
 * @param {{todayIso: string, weeks: number, cell: (iso: string) => {level: number|'none', text: string}, label: string, tone?: 'violet', months?: boolean}} o
 *   label: what the picture shows, in words, with the totals
 */
export function heatmap({ todayIso, weeks, cell, label, tone, months = false }) {
  const from = addDays(startOfWeek(todayIso), -7 * (weeks - 1));
  const grid = h('div', { class: 'heatmap', role: 'img', 'aria-label': label, dataset: { tone } },
    rangeDays(from, endOfWeek(todayIso)).map((iso) => {
      if (iso > todayIso) return h('span', { class: 'heat-cell', dataset: { level: 'none' } });
      const { level, text } = cell(iso);
      return h('span', { class: 'heat-cell', dataset: { level }, title: `${formatDay(iso)}: ${text}` });
    }));
  if (!months) return grid;
  const starts = Array.from({ length: weeks }, (_, i) => addDays(from, 7 * i));
  const marks = starts.map((iso, i) => ({ iso, i })).filter(({ iso, i }) => i < weeks - 2 && (i === 0 ? iso.slice(8) <= '14' : iso.slice(5, 7) !== starts[i - 1].slice(5, 7)));
  return h('div', { class: 'heat-calendar' },
    h('div', { class: 'heat-months', 'aria-hidden': 'true' }, marks.map(({ iso, i }) => h('span', { style: { gridColumn: `${i + 1} / span 3` } }, formatDay(iso, { month: 'short' })))),
    grid);
}

/** Color key for a heatmap. */
export const heatKey = (tone) => h('div', { class: 'heat-key', 'aria-hidden': 'true' }, 'Less',
  h('span', { class: 'heat-key-cells', dataset: { tone } }, [0, 1, 2, 3, 4].map((level) => h('span', { class: 'heat-cell', dataset: { level } }))), 'More');

/** A 1 to 5 choice that can be left blank. Read it with formData(form)[name], then Number(). */
export function scale({ label, name, value, words, hint }) {
  const hintId = hint ? nextId('hint') : null;
  return h('fieldset', { class: 'scale span-2', 'aria-describedby': hintId },
    h('legend', { class: 'field-label' }, label, h('span', { class: 'field-optional' }, ' (optional)')),
    h('div', { class: 'scale-options' }, words.map((word, i) => h('label', { class: 'scale-option' },
      h('input', { type: 'radio', name, value: String(i + 1), checked: Number(value) === i + 1 }),
      h('span', null, h('strong', null, String(i + 1)), h('span', { class: 'scale-word' }, word))))),
    hint && h('p', { class: 'field-hint', id: hintId }, hint));
}

/** Radio text from formData to a number or null. */
export const toNumber = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/** @template T @param {T[]} rows @param {(row: T) => string} keyOf @returns {Map<string, T[]>} */
export function groupBy(rows, keyOf) {
  const out = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (out.has(key)) out.get(key).push(row);
    else out.set(key, [row]);
  }
  return out;
}
