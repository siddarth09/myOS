/** The sync status shown in the header, derived from the outbox and the last cycle. */
import { getMeta } from './local.js';
import { rowKey } from './sync-core.js';

const listeners = new Set();
let last = { state: 'offline', queued: 0, lastSyncedAt: null, errors: [] };

/**
 * @param {(status: { state: 'synced'|'syncing'|'offline'|'error', queued: number, lastSyncedAt: string|null,
 *   errors: { table: string|null, id: string|null, message: string, seq: number|string|null, rpc?: string|null }[] }) => void} cb
 * @returns {() => void} unsubscribe
 */
export function onStatus(cb) {
  listeners.add(cb);
  cb(last);
  return () => listeners.delete(cb);
}

/** Recompute and announce. @param {object} c the sync engine's context */
export async function publish(c) {
  if (c.stopped) return;
  let entries;
  let files;
  let lastSyncedAt;
  try {
    [entries, files, lastSyncedAt] = await Promise.all([
      c.db.outbox.toArray(), c.db.blobs.where('status').anyOf('pending', 'failed', 'delete', 'delete_failed').toArray(), getMeta(c.db, 'lastSyncedAt'),
    ]);
  } catch (err) {
    if (c.stopped) return; // closed while reading
    throw err;
  }
  if (c.stopped) return;

  const errors = [
    ...entries.filter((e) => e.status === 'failed').map((e) => ({ table: e.table, id: e.id, message: e.error, seq: e.seq, rpc: e.rpc?.name ?? null })),
    ...files.filter((f) => f.status.endsWith('failed')).map((f) => ({ table: 'offers', id: f.offer_id, message: f.error, seq: f.path })),
  ];
  if (c.problem && c.problem.kind !== 'offline') errors.unshift({ table: null, id: null, message: c.problem.message, seq: null });
  const waiting = entries.filter((e) => e.status !== 'failed');
  const queued = new Set(waiting.map((e) => (e.op === 'rpc' ? e.seq : rowKey(e.table, e.id)))).size
    + files.filter((f) => !f.status.endsWith('failed')).length;

  let state = 'synced';
  if (!navigator.onLine) state = 'offline';
  else if (c.loop) state = 'syncing';
  else if (c.problem?.kind === 'offline') state = 'offline';
  else if (errors.length) state = 'error';
  else if (queued) state = 'syncing';
  last = { state, queued, lastSyncedAt: lastSyncedAt ?? null, errors };
  for (const cb of [...listeners]) cb(last);
}
