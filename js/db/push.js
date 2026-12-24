/** Sends the outbox. */
import { TABLES, GATED_TABLES } from './tables.js';
import { emitChange } from './bus.js';
import { client } from './remote.js';
import { normaliseRow } from './schema.js';
import { SyncStop, classifyError, readableError, stopFor } from './errors.js';
import { STALE, opensGate, pendingKeys, planBatches, planSteps, rowKey } from './sync-core.js';

/** Tables the gate RPCs change on the server. */
const RPC_TABLES = ['settings', 'goals', 'applications', 'application_events', 'offers', 'gate_events', 'savings_goals'];

const RPC_LABEL = {
  confirm_offer: 'Confirming the offer', revoke_offer: 'Revoking the offer', set_manual_unlock: 'Changing manual unlock',
};

/** Throw for problems that affect every request; return the error when only this data is at fault. */
function permanentOnly(ctx, { error, status }) {
  if (ctx.stopped) throw new SyncStop('offline', 'Sync stopped.');
  if (!error) return null;
  const kind = classifyError(error, status);
  if (kind === 'permanent') return error;
  throw stopFor(kind, error, status);
}

/**
 * Push everything that can be pushed.
 * @param {{ db: object, stopped: boolean }} ctx
 * @returns {Promise<Set<string>>} tables an RPC changed on the server, to be pulled
 */
export async function pushOutbox(ctx) {
  const changed = new Set();
  let step;
  // Re-plan after every step: writes may have arrived, and a failed RPC changes what may follow.
  while ((step = planSteps(await ctx.db.outbox.orderBy('seq').toArray())[0])) {
    if (step.type === 'rpc') {
      await sendRpc(ctx, step.entry);
      RPC_TABLES.forEach((t) => changed.add(t));
    } else {
      for (const { table, items } of planBatches(step.rows)) await sendBatch(ctx, table, items);
    }
  }
  return changed;
}

async function sendBatch(ctx, table, items) {
  const response = await client().from(table)
    .upsert(items.map((i) => i.wire), { onConflict: 'id', defaultToNull: false })
    .select();
  const error = permanentOnly(ctx, response);
  if (!error) return acknowledge(ctx.db, table, items, response.data);
  if (items.length > 1) {
    // A batch is one transaction, so one bad row fails all of it. Halve until it stands alone.
    const middle = Math.ceil(items.length / 2);
    await sendBatch(ctx, table, items.slice(0, middle));
    return sendBatch(ctx, table, items.slice(middle));
  }
  return park(ctx.db, items[0].entry, error);
}

/** Drop the sent entries and adopt the server's rows, except where a newer local write is waiting. */
async function acknowledge(db, table, items, serverRows) {
  await db.transaction('rw', db.table(table), db.outbox, async () => {
    await db.outbox.bulkDelete(items.flatMap((i) => i.entry.seqs));
    const pending = pendingKeys(await db.outbox.toArray());
    const rows = serverRows.filter((row) => !pending.has(rowKey(table, row.id))).map((row) => normaliseRow(table, row));
    await db.table(table).bulkPut(rows);
  });
  emitChange([table, 'outbox']);
}

/** Set a refused row aside, merged into one entry, so the rest of the queue moves on. */
async function park(db, entry, error) {
  const { seqs, ...latest } = entry;
  await db.transaction('rw', db.outbox, async () => {
    await db.outbox.bulkDelete(seqs);
    const newer = await db.outbox.where('[table+id]').equals([entry.table, entry.id]).and((e) => e.op !== 'rpc').first();
    if (newer) {
      // The row was edited while this was in flight; that edit is the retry.
      const omit = (newer.omit ?? []).filter((col) => (latest.omit ?? []).includes(col));
      await db.outbox.update(newer.seq, { isNew: newer.isNew || latest.isNew, omit });
      return;
    }
    await db.outbox.put({ ...latest, status: 'failed', error: readableError(error), hint: error.hint ?? null });
  });
  emitChange(['outbox']);
}

async function sendRpc(ctx, entry) {
  const { db } = ctx;
  const error = permanentOnly(ctx, await client().rpc(entry.rpc.name, entry.rpc.args));
  if (error) {
    const message = `${RPC_LABEL[entry.rpc.name]} was refused: ${readableError(error)}`;
    await db.outbox.update(entry.seq, { status: 'failed', error: message });
    emitChange(['outbox']);
    return;
  }
  await db.transaction('rw', TABLES.map((t) => db.table(t)).concat(db.outbox), async () => {
    await db.outbox.delete(entry.seq);
    const pending = pendingKeys(await db.outbox.toArray());
    // The optimistic rows carry this device's clock. Let the server's versions replace them.
    for (const { table, id } of entry.touches) {
      if (!pending.has(rowKey(table, id))) await db.table(table).update(id, { updated_at: STALE });
    }
    if (opensGate(entry.rpc)) {
      await db.outbox.where('status').equals('failed')
        .and((e) => GATED_TABLES.includes(e.table) && e.hint === 'GATE_SEALED')
        .modify({ status: 'pending', error: null });
    }
  });
  emitChange(['outbox']);
}
