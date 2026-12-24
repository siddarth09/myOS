/** View plumbing shared by Fitness, Mind and Habits: styles, live redraws, long lists, deletes, heatmaps. */
import { h, nextId } from '../dom.js';
import { refreshDailyScore, startScoreKeeper } from '../day-score.js';
import { button, confirmDialog, dataRow, toast } from '../components/index.js';
import { addDays, endOfWeek, formatDay, rangeDays, startOfWeek } from '../../util/dates.js';

const sheets = new Map();

/** Link css/views/<name>.css once, unless index.html already did. Resolves when it has loaded, or failed: an unstyled page still works. */
function loadStyles(name) {
  if (!sheets.has(name)) {
    sheets.set(name, new Promise((resolve) => {
      const href = new URL(`../../../css/views/${name}.css`, import.meta.url).href;
      if ([...document.styleSheets].some((sheet) => sheet.href === href)) { resolve(); return; } // index.html links it
      document.head.append(h('link', { rel: 'stylesheet', href, on: { load: resolve, error: () => { sheets.delete(name); resolve(); } } }));
    }));
  }
  return sheets.get(name);
}

const FOCUSABLE = 'button, a[href], input, select, summary, [tabindex="0"]';
const describe = (el) => `${el.tagName}|${el.getAttribute('aria-label') ?? el.closest('label')?.textContent ?? el.textContent}`;

/** Remember focus, open details and sideways scroll, and put them back on the new content. */
function keepPlace(root) {
  const open = [...root.querySelectorAll('details')].map((d) => d.open);
  const scrolled = [...root.querySelectorAll('.scroll-x')].map((el) => (el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 && el.scrollLeft > 0 ? null : el.scrollLeft)); // null: stay at the newest end
  const active = root.contains(document.activeElement) ? document.activeElement : null;
  const key = active && describe(active);
  const nth = active ? [...root.querySelectorAll(FOCUSABLE)].filter((el) => describe(el) === key).indexOf(active) : -1;
  return () => {
    const details = [...root.querySelectorAll('details')];
    if (details.length === open.length) details.forEach((d, i) => { d.open = open[i]; });
    [...root.querySelectorAll('.scroll-x')].forEach((el, i) => { el.scrollLeft = scrolled[i] ?? el.scrollWidth; });
    if (!active) return;
    const same = [...root.querySelectorAll(FOCUSABLE)].filter((el) => describe(el) === key);
    (same[nth] ?? same[0] ?? root.querySelector('h1'))?.focus({ preventScroll: true });
  };
}

/**
 * Draw a view and keep it current. Old content stays on screen until the new content is ready.
 * @param {HTMLElement} root @param {object} repo
 * @param {{styles: string[], tables: string[], load: () => Promise<object>, draw: (data: object) => Array<Node|null|false>}} o
 * @returns {Promise<{redraw: () => void, stop: () => void}>} redraw() repaints from the data already loaded
 */
export async function liveView(root, repo, { styles, tables, load, draw }) {
  let [data] = await Promise.all([load(), ...styles.map(loadStyles)]);
  let stopped = false;
  let run = 0;
  const paint = () => {
    const restore = keepPlace(root);
    root.replaceChildren(...draw(data).flat().filter(Boolean));
    restore();
  };
  paint();
  startScoreKeeper(repo);
  const off = repo.subscribe(tables, async () => {
    const mine = ++run;
    try {
      const next = await load();
      if (stopped || mine !== run) return;
      data = next;
      paint();
    } catch (err) {
      console.error('View refresh failed', err);
    }
  });
  // After midnight, "today" on an open page is stale.
  let day = repo.today();
  const onVisible = async () => {
    if (document.visibilityState !== 'visible' || repo.today() === day) return;
    day = repo.today();
    const mine = ++run;
    const next = await load().catch(() => null);
    if (!next || stopped || mine !== run) return;
    data = next;
    paint();
  };
  document.addEventListener('visibilitychange', onVisible);
  return {
    redraw: () => { if (!stopped) paint(); },
    stop() { stopped = true; off(); document.removeEventListener('visibilitychange', onVisible); },
  };
}

/** Run a write that has no form around it, and say so when it fails. @returns {Promise<boolean>} */
export async function attempt(work) {
  try {
    await work();
    return true;
  } catch (err) {
    toast(err?.message || 'That did not save. Try again.', { kind: 'error' });
    return false;
  }
}

/** The score keeper covers today and yesterday; a change to an earlier day needs its own refresh. */
export async function rescore(repo, ...days) {
  const recent = addDays(repo.today(), -1);
  try {
    for (const iso of new Set(days)) if (iso && iso < recent) await refreshDailyScore(repo, iso);
  } catch (err) {
    console.error('An earlier daily score did not update', err);
  }
}

/** Ask, then delete. */
export async function askDelete(repo, table, row, what, message = 'This removes it from every device.') {
  if (!await confirmDialog({ title: `Delete ${what}?`, message, confirmLabel: 'Delete', danger: true })) return;
  if (await attempt(() => repo.remove(table, row.id))) await rescore(repo, row.date);
}

/**
 * A .rows list that starts short.
 * @param {{rows: object[], toRow: (row: object) => object, state: object, key: string, step?: number, redraw: () => void, noun: string}} o
 *   state[key] holds how many are shown, so it survives redraws
 */
export function rowList({ rows, toRow, state, key, step = 5, redraw, noun }) {
  const shown = state[key] ?? step;
  const rest = rows.length - shown;
  return h('div', { class: 'stack stack--sm' },
    h('div', { class: 'rows' }, rows.slice(0, shown).map((row) => dataRow(toRow(row)))),
    rest > 0 && h('div', null, button({ label: `Show ${Math.min(rest, 20)} more ${noun}`, small: true, onClick: () => { state[key] = shown + 20; redraw(); } })));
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

/** @param {number} n @param {string} one @param {string} [many] */
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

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
