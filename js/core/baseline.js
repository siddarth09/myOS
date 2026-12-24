/** Compares a measurement with a person's own recent values. No norms, no advice. */
import { addDays } from '../util/dates.js';

const has = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

/** One value per day of a column, oldest first. */
export const series = (rows, column, fromIso, toIso) => rows.filter((r) => !r.deleted_at && r.date >= fromIso && r.date <= toIso && has(r[column]))
  .map((r) => ({ date: r.date, value: Number(r[column]) })).sort((a, b) => (a.date < b.date ? -1 : 1));

/**
 * The latest value against the days before it. The usual range is the average, give or take one standard deviation,
 * and at least `least` either way, so a very steady number is not "above" by a hair.
 * @param {object[]} rows @param {string} column
 * @param {{ today: string, days?: number, needs?: number, least?: number }} o days: how far back. needs: values before a range is given
 * @returns {{ date: string, value: number, low: number|null, high: number|null, state: 'low'|'usual'|'high'|null, points: {date: string, value: number}[] }|null}
 */
export function againstUsual(rows, column, { today, days = 28, needs = 7, least = 0 }) {
  const points = series(rows, column, addDays(today, -days), today);
  const latest = points.at(-1);
  if (!latest) return null;
  const before = points.slice(0, -1).map((p) => p.value);
  if (before.length < needs) return { ...latest, low: null, high: null, state: null, points };
  const mean = before.reduce((a, b) => a + b, 0) / before.length;
  const spread = Math.max(least, Math.sqrt(before.reduce((sum, v) => sum + (v - mean) ** 2, 0) / before.length));
  const [low, high] = [mean - spread, mean + spread];
  return { ...latest, low, high, state: latest.value < low ? 'low' : latest.value > high ? 'high' : 'usual', points };
}
