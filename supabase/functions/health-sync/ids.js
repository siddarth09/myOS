/**
 * Deterministic row ids and edit stamps. The id must stay identical to deterministicId() in js/util/id.js
 * (tests/db/health-map.test.js compares them): step_logs rows share their id with the app.
 */
import { createHash } from 'node:crypto';

const NAMESPACE = '6ba7b8119dad11d180b400c04fd430c8';

/** uuid v5 over the JSON-encoded parts. @param {...(string|number)} parts */
export function deterministicId(...parts) {
  const hash = createHash('sha1').update(NAMESPACE, 'hex').update(JSON.stringify(parts.map(String))).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return hash.toString('hex').slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export const ms = (stamp) => (stamp ? Date.parse(stamp) : 0);

/** An upstream change time as edited_at: whole milliseconds, never in the future. */
export function editStamp(stamp, nowMs = Date.now()) {
  const at = Date.parse(stamp ?? '');
  return new Date(Math.min(Number.isFinite(at) ? at : 0, nowMs)).toISOString();
}

/**
 * edited_at for a row about a day whose source has no change time (sleep, weight, steps). It is always earlier
 * than anything Sid can do to that day in the app, in every timezone, so a later edited_at means he edited it.
 */
export const dayStamp = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString();

export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
