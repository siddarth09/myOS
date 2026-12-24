/**
 * All date math lives here. A day is a 'YYYY-MM-DD' string; arithmetic runs on UTC midnights
 * so daylight-saving changes can never add or drop a day.
 */
const DAY_MS = 86400000;
const DEFAULT_TZ = 'America/New_York';

const toMs = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);
const pad = (n) => String(n).padStart(2, '0');

/** True for a real calendar day written as YYYY-MM-DD. @param {unknown} s */
export function isValidIso(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const ms = toMs(s);
  return Number.isFinite(ms) && fromMs(ms) === s;
}

/** The calendar day in a timezone. @param {string} [tz] @param {Date} [now] */
export function today(tz = DEFAULT_TZ, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz || DEFAULT_TZ, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** @param {string} iso @param {number} n */
export const addDays = (iso, n) => fromMs(toMs(iso) + n * DAY_MS);

/** Days from a to b (b - a). @param {string} aIso @param {string} bIso */
export const diffDays = (aIso, bIso) => Math.round((toMs(bIso) - toMs(aIso)) / DAY_MS);

/** 0 = Sunday … 6 = Saturday. @param {string} iso */
export const weekday = (iso) => new Date(toMs(iso)).getUTCDay();

/** Monday of the week. @param {string} iso */
export const startOfWeek = (iso) => addDays(iso, -((weekday(iso) + 6) % 7));

/** Sunday of the week. @param {string} iso */
export const endOfWeek = (iso) => addDays(startOfWeek(iso), 6);

/** @param {string} iso */
export const isSunday = (iso) => weekday(iso) === 0;

/** Every day from one date to another, inclusive; empty when reversed. */
export function rangeDays(fromIso, toIso) {
  const n = diffDays(fromIso, toIso);
  return n < 0 ? [] : Array.from({ length: n + 1 }, (_, i) => addDays(fromIso, i));
}

/** @param {string} iso */
export const startOfMonth = (iso) => `${iso.slice(0, 7)}-01`;

/** @param {string} iso */
export function endOfMonth(iso) {
  const [y, m] = iso.split('-').map(Number);
  return fromMs(Date.UTC(y, m, 0));
}

/** Same day n months away, clamped to the month's last day (Jan 31 + 1 → Feb 28). */
export function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const first = fromMs(Date.UTC(y, m - 1 + n, 1));
  const last = Number(endOfMonth(first).slice(8));
  return `${first.slice(0, 8)}${pad(Math.min(d, last))}`;
}

/** @param {number} year */
export function firstSundayOfNovember(year) {
  const first = `${year}-11-01`;
  return addDays(first, (7 - weekday(first)) % 7);
}

/** Next semi-monthly payday (15th or last day), strictly after the given day. */
export function nextPayday(startIso) {
  const mid = `${startIso.slice(0, 7)}-15`;
  if (startIso < mid) return mid;
  const last = endOfMonth(startIso);
  return startIso < last ? last : `${addDays(last, 1).slice(0, 7)}-15`;
}

const formatters = new Map();

/** 'Sun, Nov 7' by default; pass Intl.DateTimeFormat options to change it. */
export function formatDay(iso, opts = { weekday: 'short', month: 'short', day: 'numeric' }) {
  if (!isValidIso(iso)) return '';
  // Building a formatter is slow, and a heatmap page formats over a thousand days.
  const key = JSON.stringify(opts);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }));
  return formatters.get(key).format(new Date(toMs(iso)));
}

/** 'Oct 5–11' or 'Sep 28 – Oct 4'. @param {string} from @param {string} to */
export function formatRange(from, to) {
  const short = (iso) => formatDay(iso, { month: 'short', day: 'numeric' });
  if (from === to) return short(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${short(from)}–${Number(to.slice(8))}` : `${short(from)} – ${short(to)}`;
}
