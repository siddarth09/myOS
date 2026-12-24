/** Fetches what changed on the server since the last pull, table by table. */
import { emitChange } from './bus.js';
import { client } from './remote.js';
import { NEW_TABLES } from './tables.js';
import { normaliseRow } from './schema.js';
import { SyncStop, classifyError, stopFor } from './errors.js';
import { afterFilter, nextCursor, pendingKeys, pullStart, rowKey, shouldApplyRemote } from './sync-core.js';

const PAGE = 1000;
const OVERLAP_MS = 60000;
const PARALLEL = 6;

const cursorKey = (table) => `cursor:${table}`;

/** @param {{ db: object, stopped: boolean }} ctx @param {Iterable<string>} tables */
export async function pullTables(ctx, tables) {
  const queue = [...tables];
  const worker = async () => {
    while (queue.length) await pullTable(ctx, queue.shift());
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
}

/** Forget where pulls got to, so the next one re-reads the tables. */
export const resetCursors = (db, tables) => db.meta.bulkDelete(tables.map(cursorKey));

async function pullTable(ctx, table) {
  const { db } = ctx;
  const startedMs = Date.now();
  const cursor = (await db.meta.get(cursorKey(table)))?.value;
  let after = pullStart(cursor, OVERLAP_MS);
  let last = null;
  for (;;) {
    let query = client().from(table).select('*');
    if (after) query = query.or(afterFilter(after));
    const { data, error, status } = await query.order('updated_at').order('id').limit(PAGE);
    if (ctx.stopped) throw new SyncStop('offline', 'Sync stopped.');
    if (error && NEW_TABLES.includes(table) && ['PGRST205', '42P01'].includes(error.code)) return;
    if (error) throw stopFor(classifyError(error, status), { message: `Could not load ${table}: ${error.message}` }, status);
    if (!data.length) break;
    if (await applyRows(db, table, data)) emitChange([table]);
    last = data.at(-1);
    // A server may cap pages below PAGE, so only an empty page ends the pull.
    after = { at: last.updated_at, id: last.id };
  }
  await db.meta.put({ key: cursorKey(table), value: nextCursor(cursor, last, startedMs, OVERLAP_MS) });
}

/** @returns {Promise<number>} how many local rows changed */
async function applyRows(db, table, remoteRows) {
  return db.transaction('rw', db.table(table), db.outbox, async () => {
    const pending = pendingKeys(await db.outbox.toArray());
    const locals = await db.table(table).bulkGet(remoteRows.map((r) => r.id));
    const apply = remoteRows.filter((r, i) => shouldApplyRemote(locals[i], r, pending.has(rowKey(table, r.id))));
    if (apply.length) await db.table(table).bulkPut(apply.map((r) => normaliseRow(table, r)));
    return apply.length;
  });
}
