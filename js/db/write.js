/** Local writes: each one updates the row and appends to the outbox in the same transaction. */
import { isUnlocked } from '../core/gate.js';
import { checkFood } from '../core/diet-guard.js';
import { uuid } from '../util/id.js';
import { getDb, currentUserId } from './local.js';
import { tickScope, ticksFor } from './habit-ticks.js';
import { emitChange } from './bus.js';
import { GATED_TABLES } from './tables.js';
import { nextPayday } from '../util/dates.js';
import { CHILDREN, RPC_COLUMNS, naturalId, normaliseRow, toWire, withDefaults } from './schema.js';
import { nextEditedAt } from './sync-core.js';
import { DietError, GateError, storageError } from './errors.js';

const GATED_GOAL = { runs: 'half_marathon', run_plan_sessions: 'half_marathon', trek_plan_sessions: 'ebc', bike_purchase: 'bike' };

/** Tables the write path reads or writes for `table`; the transaction must cover them all. */
function scope(db, table) {
  const names = new Set([table, 'outbox', ...(CHILDREN[table] ?? []).map(([child]) => child)]);
  if (GATED_TABLES.includes(table)) ['offers', 'settings', 'goals', 'savings_goals'].forEach((t) => names.add(t));
  return [...names].map((name) => db.table(name));
}

/**
 * Whether a new row needs the gate open, as in SQL private.require_gate. Throws when it does and
 * the gate is closed.
 */
async function checkGate(db, table, row) {
  if (!GATED_TABLES.includes(table)) return false;
  const goalKey = GATED_GOAL[table] ?? (await db.savings_goals.get(row.savings_goal_id ?? ''))?.key;
  if (table === 'savings_contributions' && !['bike', 'ebc'].includes(goalKey)) return false;
  const goals = await db.goals.toArray();
  if (isUnlocked(goalKey, { goals })) return false;
  const [offers, [settings]] = [await db.offers.toArray(), await db.settings.toArray()];
  if (!isUnlocked(goalKey, { goals, offers, settings })) throw new GateError();
  return true;
}

/**
 * Queue a row. A failed entry for the same row is replaced, so fixing the value also retries it.
 * Call inside a transaction that includes outbox.
 */
export async function enqueueRow(db, table, row, { isNew, needsGate, omit = [], op = 'upsert', queuedAt }) {
  const previous = await db.outbox.where('[table+id]').equals([table, row.id]).and((e) => e.op !== 'rpc').toArray();
  const failed = previous.filter((e) => e.status === 'failed');
  for (const entry of failed) {
    isNew ||= entry.isNew;
    omit = omit.filter((col) => (entry.omit ?? []).includes(col));
  }
  if (failed.length) await db.outbox.bulkDelete(failed.map((e) => e.seq));
  await db.outbox.add({ table, id: row.id, op, row, isNew, needsGate, omit, status: 'pending', queued_at: queuedAt });
}

/**
 * Correcting an offer the server refused to confirm: the RPC carries the whole offer, so the
 * correction goes into it and it is sent again from its place in the queue.
 */
async function amendRefusedConfirm(db, row) {
  const refused = await db.outbox.where('[table+id]').equals(['offers', row.id])
    .and((e) => e.op === 'rpc' && e.rpc.name === 'confirm_offer' && e.status === 'failed').first();
  if (!refused || row.deleted_at) return false;
  const args = { ...refused.rpc.args, p_offer: toWire('offers', row), p_first_payday: row.start_date ? nextPayday(row.start_date) : null };
  await db.outbox.update(refused.seq, { rpc: { ...refused.rpc, args }, status: 'pending', error: null });
  return true;
}

/** Apply one partial inside the transaction. */
async function writeOne(db, userId, table, partial) {
  const patch = normaliseRow(table, partial);
  const generatedId = patch.id ? null : naturalId(userId, table, patch);
  const id = patch.id ?? generatedId ?? uuid();
  const existing = await db.table(table).get(id);
  const now = nextEditedAt(existing);
  // Saving a natural-key row again (a habit checked after being unchecked) brings it back.
  if (generatedId && existing?.deleted_at && !('deleted_at' in patch)) patch.deleted_at = null;

  const merged = { created_at: now, deleted_at: null, ...existing, ...patch, id, user_id: userId, updated_at: now, edited_at: now };
  const row = normaliseRow(table, withDefaults(table, merged));
  if (table === 'quick_meals' && !row.deleted_at) {
    const { ok, matches } = checkFood({ name: row.name, ingredients: row.ingredients });
    if (!ok) throw new DietError(matches);
  }
  const needsGate = !existing && await checkGate(db, table, row);

  await db.table(table).put(row);
  if (table === 'offers' && await amendRefusedConfirm(db, row)) return row;
  const omit = existing ? (RPC_COLUMNS[table] ?? []).filter((col) => !(col in patch)) : [];
  await enqueueRow(db, table, row, { isNew: !existing, needsGate, omit, op: row.deleted_at ? 'delete' : 'upsert', queuedAt: now });

  if (existing && Boolean(existing.deleted_at) !== Boolean(row.deleted_at)) await cascade(db, table, existing, row, now);
  return row;
}

/** Removing a parent removes its rows; restoring it brings back the ones removed with it. */
async function cascade(db, table, before, after, now) {
  for (const [child, column] of CHILDREN[table] ?? []) {
    const rows = await db.table(child).where(column).equals(after.id).toArray();
    for (const row of rows) {
      if (after.deleted_at ? row.deleted_at : row.deleted_at !== before.deleted_at) continue;
      const next = { ...row, deleted_at: after.deleted_at, updated_at: now, edited_at: nextEditedAt(row, Date.parse(now)) };
      await db.table(child).put(next);
      await enqueueRow(db, child, next, { isNew: false, op: next.deleted_at ? 'delete' : 'upsert', queuedAt: now });
    }
  }
}

const DAY_COLUMN = { applications: 'applied_on', outreach: 'sent_on' };
const dayListeners = new Set();

/**
 * Hear which days a write on this device belongs to, before and after the change. Pulls and imports stay silent.
 * @param {(table: string, days: string[]) => void} cb @returns {() => void} unsubscribe
 */
export function onLogged(cb) {
  dayListeners.add(cb);
  return () => dayListeners.delete(cb);
}

/**
 * @param {string} table @param {object[]} partials
 * @param {{ tick?: boolean }} [options] tick: also tick the seeded habits these logs complete
 * @returns {Promise<object[]>} the full rows
 */
export async function saveRows(table, partials, { tick = false } = {}) {
  const db = getDb();
  const userId = currentUserId();
  const extra = tick ? tickScope(table) : [];
  let ticked = false;
  const days = new Set();
  const dayOf = (row) => row?.[DAY_COLUMN[table] ?? 'date'];
  const rows = await db.transaction('rw', [...new Set([...scope(db, table), ...extra.map((t) => db.table(t))])], async () => {
    const out = [];
    for (const partial of partials) {
      const before = partial.id ? await db.table(table).get(partial.id) : undefined;
      const row = await writeOne(db, userId, table, partial);
      out.push(row);
      for (const day of [dayOf(before), dayOf(row)]) if (day) days.add(day);
      if (!extra.length) continue;
      for (const check of await ticksFor(db, userId, table, row, before)) {
        await writeOne(db, userId, 'habit_checks', check);
        ticked = true;
      }
    }
    return out;
  }).catch((err) => { throw storageError(err); });
  if (rows.length) emitChange([table, ...(CHILDREN[table] ?? []).map(([child]) => child), ...(ticked ? ['habit_checks'] : []), 'outbox']);
  if (days.size) dayListeners.forEach((cb) => cb(table, [...days]));
  return rows;
}

/** Soft delete. Unknown and already deleted ids are ignored. */
export async function removeRows(table, ids) {
  const existing = (await getDb().table(table).bulkGet(ids)).filter((row) => row && !row.deleted_at);
  const deletedAt = new Date().toISOString();
  await saveRows(table, existing.map(({ id }) => ({ id, deleted_at: deletedAt })));
}
