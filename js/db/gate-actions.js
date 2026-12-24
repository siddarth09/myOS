/**
 * Offer confirm, revoke, and manual unlock. Each applies its effects locally at once and queues
 * the matching RPC as a barrier. `touches` lists the rows it changed (pulls leave them alone until
 * the RPC lands); `undo` holds their previous values in case the server refuses it.
 */
import { gateOpen } from '../core/gate.js';
import { nextPayday } from '../util/dates.js';
import { uuid } from '../util/id.js';
import { getDb, currentUserId } from './local.js';
import { emitChange } from './bus.js';
import { normaliseRow, toWire, withDefaults } from './schema.js';
import { STALE, goalPatches, nextEditedAt, opensGate, rpcSubject } from './sync-core.js';
import { resetCursors } from './pull.js';
import { saveRows } from './write.js';
import { storageError } from './errors.js';
import { discardOfferFile } from './files.js';

const GATE_TABLES = ['offers', 'settings', 'goals', 'applications', 'savings_goals', 'run_plan_sessions', 'trek_plan_sessions', 'runs'];
const PLAN_TABLES = ['run_plan_sessions', 'trek_plan_sessions'];

// The wrapper must itself be `async`: Dexie only keeps a transaction alive across native awaits when it is.
const inGateTx = (db, fn) => db.transaction('rw', [...GATE_TABLES, 'outbox', 'meta'].map((t) => db.table(t)), async () => fn())
  .then((result) => {
    emitChange([...GATE_TABLES, 'outbox']);
    return result;
  }, (err) => { throw storageError(err); });

/** Collects local effects of one RPC. */
function recorder(db, at) {
  const touches = [];
  const undo = [];
  return {
    touches,
    undo,
    async patch(table, row, patch) {
      touches.push({ table, id: row.id });
      if (table !== 'goals') {
        undo.push({ table, id: row.id, before: Object.fromEntries(Object.keys(patch).map((k) => [k, row[k] ?? null])) });
      }
      const editedAt = nextEditedAt(row, Date.parse(at));
      await db.table(table).put({ ...row, ...patch, edited_at: editedAt, updated_at: editedAt });
    },
  };
}

async function gateIsOpen(db) {
  const [offers, [settings]] = [await db.offers.toArray(), await db.settings.toArray()];
  return gateOpen({ offers, settings });
}

/** Goals are not undone from a snapshot: their status always follows the gate. */
async function alignGoals(db, rec, at) {
  const goals = await db.goals.toArray();
  for (const { id, patch } of goalPatches(goals, await gateIsOpen(db), at)) {
    await rec.patch('goals', goals.find((g) => g.id === id), patch);
  }
}

async function findFailed(db, name, subject) {
  return (await db.outbox.where('status').equals('failed').toArray())
    .find((e) => e.op === 'rpc' && e.rpc.name === name && rpcSubject(e.rpc) === subject);
}

/** Queue the RPC, or put it back in the place of its failed predecessor, ahead of the rows waiting on it. */
async function enqueueRpc(db, rpc, rec, at, failed) {
  const entry = {
    op: 'rpc', table: 'offers', id: rpc.args.p_offer?.id ?? rpc.args.p_offer_id ?? 'manual_unlock',
    rpc, touches: rec.touches, undo: rec.undo, status: 'pending', queued_at: at,
  };
  if (!failed) return db.outbox.add(entry);
  return db.outbox.put({
    ...entry, seq: failed.seq, touches: [...failed.touches, ...rec.touches], undo: [...failed.undo, ...rec.undo],
  });
}

/**
 * @param {{ offer: object, applicationId?: string|null }} input
 */
export async function confirmOffer({ offer, applicationId = null }) {
  const db = getDb();
  const userId = currentUserId();
  const id = offer.id ?? uuid();
  const subject = `offer:${id}`;
  const current = await db.offers.get(id);
  if (current?.confirmed_at && !current.revoked_at && !current.deleted_at && !(await findFailed(db, 'confirm_offer', subject))) {
    // Already confirmed: this is an edit of its details.
    const { confirmed_at: _confirmed, revoked_at: _revoked, ...details } = offer;
    await saveRows('offers', [details]);
    return;
  }

  await inGateTx(db, async () => {
    const failed = await findFailed(db, 'confirm_offer', subject);
    const existing = await db.offers.get(id);
    const at = nextEditedAt(existing);
    const rec = recorder(db, at);
    const row = withDefaults('offers', normaliseRow('offers', {
      created_at: at, ...existing, ...offer, id, user_id: userId,
      confirmed_at: at, revoked_at: null, deleted_at: null, edited_at: at, updated_at: at,
    }));
    await db.offers.put(row);
    rec.touches.push({ table: 'offers', id });
    if (!failed) {
      const before = existing && { confirmed_at: existing.confirmed_at ?? null, revoked_at: existing.revoked_at ?? null };
      rec.undo.push({ table: 'offers', id, before: before ?? null });
    }
    // The RPC carries the whole row, so a refused draft no longer matters.
    await db.outbox.where('[table+id]').equals(['offers', id]).and((e) => e.op !== 'rpc' && e.status === 'failed').delete();

    const application = applicationId && await db.applications.get(applicationId);
    if (application && !application.deleted_at && application.status !== 'offer') {
      await rec.patch('applications', application, { status: 'offer' });
    }
    const payday = row.start_date ? nextPayday(row.start_date) : null;
    if (payday) {
      for (const goal of await db.savings_goals.toArray()) {
        if (['bike', 'ebc'].includes(goal.key) && !goal.deleted_at) await rec.patch('savings_goals', goal, { start_funding_on: payday });
      }
    }
    await alignGoals(db, rec, at);
    const args = { p_offer: toWire('offers', row), p_application_id: applicationId, p_first_payday: payday };
    await enqueueRpc(db, { name: 'confirm_offer', args }, rec, at, failed);
  });
}

/** @param {string} offerId */
export async function revokeOffer(offerId) {
  const db = getDb();
  let refused;
  await inGateTx(db, async () => {
    refused = await findFailed(db, 'confirm_offer', `offer:${offerId}`);
    // The server never accepted this offer, so there is nothing to revoke there.
    if (refused) return discardRpc(db, refused);
    const offer = await db.offers.get(offerId);
    if (!offer?.confirmed_at || offer.revoked_at) return undefined;
    const at = nextEditedAt(offer);
    const rec = recorder(db, at);
    await rec.patch('offers', offer, { revoked_at: at });
    await alignGoals(db, rec, at);
    return enqueueRpc(db, { name: 'revoke_offer', args: { p_offer_id: offerId, p_edited_at: at } }, rec, at);
  });
  if (refused) await discardLetterOf(refused);
}

/** @param {boolean} on */
export async function setManualUnlock(on) {
  const db = getDb();
  await inGateTx(db, async () => {
    let failed = await findFailed(db, 'set_manual_unlock', 'set_manual_unlock');
    if (failed && !on) {
      await discardRpc(db, failed);
      failed = undefined;
    }
    const [settings] = await db.settings.toArray();
    if (!settings) throw new Error('Your data is still loading. Try again in a moment.');
    if (settings.manual_unlock === on && !failed) return;
    const at = nextEditedAt(settings);
    const rec = recorder(db, at);
    await rec.patch('settings', settings, { manual_unlock: on });
    await alignGoals(db, rec, at);
    await enqueueRpc(db, { name: 'set_manual_unlock', args: { p_on: on, p_edited_at: at } }, rec, at, failed);
  });
}

/**
 * Give up on a refused RPC: restore what it changed, along with later RPCs that waited for it.
 * Logged rows stay queued; plan sessions it brought in are dropped, since plans can be regenerated.
 * Call inside the gate transaction.
 */
async function discardRpc(db, entry) {
  const later = (await db.outbox.where('seq').above(entry.seq).toArray())
    .filter((e) => e.op === 'rpc' && rpcSubject(e.rpc) === rpcSubject(entry.rpc));
  const doomed = [entry, ...later];
  for (const { undo } of doomed.toReversed()) {
    for (const { table, id, before } of undo.toReversed()) {
      if (before) {
        await db.table(table).update(id, { ...before, updated_at: STALE });
      } else {
        await db.table(table).delete(id);
        await db.outbox.where('[table+id]').equals([table, id]).delete();
      }
    }
  }
  await db.outbox.bulkDelete(doomed.map((e) => e.seq));

  const at = new Date().toISOString();
  await alignGoals(db, recorder(db, at), at);
  const touched = doomed.flatMap((e) => e.touches);
  for (const { table, id } of touched) await db.table(table).update(id, { updated_at: STALE });
  await resetCursors(db, [...new Set(touched.map((t) => t.table)), 'goals']);
  if (opensGate(entry.rpc) && !(await gateIsOpen(db))) await dropUnsentPlans(db, entry.seq);
}

async function dropUnsentPlans(db, afterSeq) {
  const entries = await db.outbox.where('seq').above(afterSeq).toArray();
  const dropped = new Set(entries.filter((e) => e.isNew && PLAN_TABLES.includes(e.table)).map((e) => e.id));
  if (!dropped.size) return;
  await db.outbox.bulkDelete(entries.filter((e) => dropped.has(e.id)).map((e) => e.seq));
  for (const table of PLAN_TABLES) await db.table(table).bulkDelete([...dropped]);
  for (const entry of entries) {
    if (entry.table !== 'runs' || !dropped.has(entry.row.plan_session_id)) continue;
    await db.runs.update(entry.id, { plan_session_id: null });
    await db.outbox.update(entry.seq, { row: { ...entry.row, plan_session_id: null } });
  }
}

/** Discard a refused RPC from the sync error list. */
export async function discardFailedRpc(entry) {
  const db = getDb();
  await inGateTx(db, () => discardRpc(db, entry));
  await discardLetterOf(entry);
}

/** An offer that was never confirmed takes its letter with it. */
const discardLetterOf = ({ rpc }) => (rpc.name === 'confirm_offer' ? discardOfferFile(rpc.args.p_offer.letter_path) : null);
