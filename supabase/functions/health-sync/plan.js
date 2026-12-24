/**
 * What an import changes, decided from what is stored. Pure: every function takes rows and returns a plan.
 *
 * Whose version wins follows from edited_at. An imported workout carries its upstream change time and
 * everything else carries dayStamp(), so a later edited_at in the database means Sid edited or deleted the
 * row in the app, and only an upstream change after that replaces it.
 */
import { dayStamp, deterministicId, ms } from './ids.js';

const MINUTE = 60000;
const live = (row) => !row.deleted_at;
const same = (a, b) => (a ?? null) === (b ?? null);

/** @returns {'insert'|'replace'|'same'|'keep'} 'same': stored from this very version. 'keep': Sid changed it since. */
export function decide(stamp, stored) {
  if (!stored) return 'insert';
  const [upstream, here] = [ms(stamp), ms(stored.edited_at)];
  return upstream > here ? 'replace' : upstream === here ? 'same' : 'keep';
}

const WORKOUT_COLUMNS = ['date', 'kind', 'duration_min', 'notes'];
const workoutDiffers = (row, stored) => !live(stored) || ms(row.started_at) !== ms(stored.started_at) || WORKOUT_COLUMNS.some((c) => !same(row[c], stored[c]));

function span(row) {
  const start = ms(row.started_at);
  return start ? { start, end: start + Math.max(1, Number(row.duration_min) || 1) * MINUTE } : null;
}

/** The same session seen by two apps: they share ten minutes, or half of the shorter one. Back-to-back sessions do not. */
export function overlaps(a, b) {
  const [x, y] = [span(a), span(b)];
  if (!x || !y) return false;
  const shared = Math.min(x.end, y.end) - Math.max(x.start, y.start);
  return shared > 0 && shared >= Math.min(10 * MINUTE, (x.end - x.start) / 2, (y.end - y.start) / 2);
}

/**
 * Is this hand-logged entry clearly the workout being imported? Same day, same kind, and lengths within ten
 * minutes or a quarter of each other. An entry without a length matches too, except for the vague kind "other".
 */
export function sameSession(row, hand) {
  if (row.date !== hand.date || row.kind !== hand.kind) return false;
  const [a, b] = [Number(row.duration_min) || 0, Number(hand.duration_min) || 0];
  if (!a || !b) return row.kind !== 'other';
  return Math.abs(a - b) <= Math.max(10, Math.max(a, b) / 4);
}

/** Entries logged by hand, with runs from the half marathon log counted as workouts. */
export const handLogged = (workouts, runs = []) => [
  ...workouts.filter((w) => live(w) && !w.source),
  ...runs.filter(live).map((r) => ({ id: r.id, date: r.date, kind: 'run', duration_min: r.duration_s ? r.duration_s / 60 : null })),
];

/**
 * Find the hand-logged entry a new import repeats. links remembers { [hand entry id]: external id }, so one
 * entry stands for one workout per provider, and a later sync gives the same answer.
 */
function claim(row, hand, links) {
  if (Object.values(links).includes(row.external_id)) return true;
  const match = hand.find((entry) => !links[entry.id] && sameSession(row, entry));
  if (match) links[match.id] = row.external_id;
  return Boolean(match);
}

/** Not edited in the app since it was imported. stamps: { [external id]: upstream change time } from the last sync. */
const untouched = (row, stamps, stamp) => ms(row.edited_at) <= Math.max(ms(row.created_at), ms(stamps[row.external_id]), ms(stamp));

/**
 * @param {{ candidates: object[], rows: object[], sets: object[], links: object, googleStamps?: object }} o
 *   candidates from hevyWorkout(). rows: stored workouts around these days, deleted ones too. sets: their stored sets.
 * @returns {{ workouts: object[], sets: object[], removeSets: string[], remove: object[], links: object }}
 *   workouts and sets to upsert, ids of sets that are gone upstream, and Google copies to remove
 */
export function planHevy({ candidates, rows, sets, links: before, googleStamps = {} }) {
  const links = { ...before };
  const plan = { workouts: [], sets: [], removeSets: [], remove: [], links };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const hand = handLogged(rows);
  const google = rows.filter((r) => r.source === 'google_health' && live(r));
  for (const { row, stamp, sets: wanted } of candidates) {
    const stored = byId.get(row.id);
    const verdict = decide(stamp, stored);
    if (verdict === 'insert' && claim(row, hand, links)) continue;
    plan.remove.push(...google.filter((g) => overlaps(row, g) && untouched(g, googleStamps) && !plan.remove.includes(g)));
    if (verdict === 'keep') continue;
    if (verdict !== 'same' || workoutDiffers(row, stored)) plan.workouts.push(row);
    // Sets are compared even for a known version: an earlier sync may have stopped between the two writes.
    const known = new Map(sets.filter((s) => s.workout_id === row.id).map((s) => [s.id, s]));
    plan.sets.push(...wanted.filter((s) => {
      const old = known.get(s.id);
      return !old || !live(old) || verdict === 'replace' || ['exercise', 'set_no', 'reps', 'weight_kg', 'rpe'].some((c) => !same(s[c], old[c]));
    }));
    const kept = new Set(wanted.map((s) => s.id));
    plan.removeSets.push(...[...known.values()].filter((s) => live(s) && !kept.has(s.id)).map((s) => s.id));
  }
  return plan;
}

/**
 * @param {{ candidates: object[], rows: object[], runs: object[], from: string, to: string, links: object, stamps: object, hevyConnected: boolean }} o
 *   candidates: everything Google has from `from` to `to`. stamps: as saved by the last sync.
 * @returns {{ workouts: object[], remove: object[], links: object, stamps: object }}
 */
export function planGoogle({ candidates, rows, runs, from, to, links: before, stamps, hevyConnected }) {
  const links = { ...before };
  const plan = { workouts: [], remove: [], links, stamps: Object.fromEntries(candidates.map((c) => [c.externalId, c.stamp])) };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const hand = handLogged(rows, runs);
  // A Hevy workout deleted in the app must not come back as its Google copy. One removed by disconnecting Hevy may.
  const hevy = rows.filter((r) => r.source === 'hevy' && (live(r) || hevyConnected));
  for (const { row, stamp } of candidates) {
    const stored = byId.get(row.id);
    if (hevy.some((w) => overlaps(row, w))) {
      if (stored && live(stored) && untouched(stored, stamps, stamp)) plan.remove.push(stored);
      continue;
    }
    const verdict = decide(stamp, stored);
    if (verdict === 'insert' ? claim(row, hand, links) : verdict === 'keep') continue;
    if (verdict !== 'same' || workoutDiffers(row, stored)) plan.workouts.push(row);
  }
  // Deleted in Google Health, or merged there into another recording.
  const seen = new Set(candidates.map((c) => c.row.id));
  plan.remove.push(...rows.filter((r) => r.source === 'google_health' && live(r) && r.date >= from && r.date <= to && !seen.has(r.id) && untouched(r, stamps)));
  return plan;
}

const asImported = (row) => ms(row.edited_at) <= ms(dayStamp(row.date));

/** One night per wake date. A night logged by hand stays, and the imported copy goes. */
export function planSleep({ userId, nights, rows, from, to }) {
  const plan = { upsert: [], remove: [] };
  const hand = new Set(rows.filter((r) => live(r) && !r.source).map((r) => r.date));
  const wanted = new Set();
  for (const { date, hours } of nights) {
    if (hand.has(date) || date < from || date > to) continue;
    wanted.add(date);
    const externalId = `night:${date}`;
    const id = deterministicId(userId, 'sleep_logs', 'google_health', externalId);
    // Moved to another day in the app: it is still the same night.
    const stored = rows.find((r) => r.id === id);
    if (stored && (!asImported(stored) || (live(stored) && Number(stored.hours) === hours))) continue;
    plan.upsert.push({ id, user_id: userId, date, hours, source: 'google_health', external_id: externalId, edited_at: dayStamp(date), deleted_at: null });
  }
  plan.remove = rows.filter((r) => r.source && live(r) && asImported(r) && r.date >= from && r.date <= to && !wanted.has(r.date));
  return plan;
}

/** @returns {object[]} rows to upsert. Their ids match the ones the app would make. */
export function planSteps({ userId, days, rows }) {
  const stored = new Map(rows.map((r) => [r.date, r]));
  return days.filter(({ date, steps }) => {
    const row = stored.get(date);
    return !row || (asImported(row) && (!live(row) || row.steps !== steps));
  }).map(({ date, steps }) => ({
    id: deterministicId(userId, 'step_logs', date), user_id: userId, date, steps, source: 'google_health', edited_at: dayStamp(date), deleted_at: null,
  }));
}

/**
 * Body measurements: one row per day, whoever measured it. The provider that made the row keeps its values
 * current; on a day somebody else already has, only the blanks are filled.
 * @param {{ userId: string, provider: string, days: object[], rows: object[], filled: Record<string, string[]> }} o
 *   filled: columns already added to hand-logged rows, by day, so a value Sid clears stays cleared
 * @returns {{ upsert: object[], patch: { row: object, values: object }[], remove: object[], filled: object }}
 */
export function planBody({ userId, provider, days, rows, filled: before }) {
  const plan = { upsert: [], patch: [], remove: [], filled: { ...before } };
  for (const { date, values } of days) {
    const externalId = `day:${date}`;
    const id = deterministicId(userId, 'body_metrics', provider, externalId);
    const today = rows.filter((r) => r.date === date);
    const mine = rows.find((r) => r.id === id);
    const hand = today.find((r) => live(r) && !r.source);
    const blanks = (row, skip = []) => Object.fromEntries(Object.entries(values).filter(([c]) => same(row[c], null) && !skip.includes(c)));
    if (hand) {
      const add = blanks(hand, plan.filled[date]);
      if (Object.keys(add).length) {
        plan.patch.push({ row: hand, values: add });
        plan.filled[date] = [...(plan.filled[date] ?? []), ...Object.keys(add)];
      }
      if (mine && live(mine) && asImported(mine)) plan.remove.push(mine);
      continue;
    }
    // Edited or deleted in the app: that day is Sid's.
    if ((mine && !asImported(mine)) || today.some((r) => r.source && !asImported(r))) continue;
    const other = today.find((r) => live(r) && r.id !== id);
    if (other) {
      const add = blanks(other);
      if (Object.keys(add).length) plan.patch.push({ row: other, values: add });
    } else if (!mine || !live(mine) || Object.entries(values).some(([c, v]) => Number(mine[c]) !== v)) {
      plan.upsert.push({ id, user_id: userId, date, ...values, source: provider, external_id: externalId, edited_at: dayStamp(date), deleted_at: null });
    }
  }
  return plan;
}
