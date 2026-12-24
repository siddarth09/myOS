/**
 * The sync engine: when to push and pull, and one cycle at a time across all tabs. cycle.js does
 * the work of a cycle, status.js describes it to the user.
 */
import { closeDb, openDb, setMeta } from './local.js';
import { closeChannel, emitChange, onChange, openChannel } from './bus.js';
import { client, isConfigured, onAuthChange } from './remote.js';
import { TABLES } from './tables.js';
import { SyncStop, backoffMs, storageError } from './errors.js';
import { STALE, planSteps, rowKey, timestampMicros } from './sync-core.js';
import { resetCursors } from './pull.js';
import { runCycle } from './cycle.js';
import { publish } from './status.js';
import { discardFailedRpc } from './gate-actions.js';
import { loadTimezone } from './clock.js';

export { onStatus } from './status.js';

const FLUSH_MS = 1500;
const POLL_MS = 60000;
const POLL_WHEN_LIVE_MS = 600000;

/** The running engine, or null. Everything async checks ctx.stopped before acting. */
let ctx = null;

/**
 * Open the user's local data and start syncing. Resolves as soon as local data is readable; it
 * never waits for the network. On a new device settings() is empty until the first load finishes.
 * @param {string} userId
 */
export async function startSync(userId) {
  if (ctx?.userId === userId) return;
  await stopSync();
  const db = await openDb(userId);
  openChannel(userId);
  await loadTimezone(db);
  navigator.storage?.persist?.().catch(() => {});

  const c = {
    userId, db, stopped: false, loop: null, wanted: false, pull: new Set(), problem: null, attempt: 0,
    flushTimer: null, retryTimer: null, live: false, channel: null, lastFullPull: 0, off: [],
  };
  ctx = c;
  const listen = (target, type, fn) => {
    target.addEventListener(type, fn);
    c.off.push(() => target.removeEventListener(type, fn));
  };
  listen(window, 'online', () => syncNow());
  listen(window, 'offline', () => publish(c));
  listen(document, 'visibilitychange', () => (document.visibilityState === 'visible' ? syncNow() : flush(c)));
  c.off.push(onChange((tables, fromOtherTab) => {
    if (tables.includes('settings')) loadTimezone(db).catch(() => {});
    // The tab that wrote does the sending; others only step in if it was closed.
    if (tables.includes('outbox')) scheduleFlush(c, fromOtherTab ? FLUSH_MS * 4 : FLUSH_MS);
    if (tables.includes('outbox') || tables.includes('sync')) publish(c);
  }));
  c.off.push(onAuthChange((session, event) => {
    if (session?.user.id === userId && ['SIGNED_IN', 'TOKEN_REFRESHED'].includes(event) && c.problem?.kind === 'auth') syncNow();
  }));
  const poll = setInterval(() => {
    const age = Date.now() - c.lastFullPull;
    if (document.visibilityState === 'visible' && age > (c.live ? POLL_WHEN_LIVE_MS : POLL_MS)) kick(c, TABLES);
  }, POLL_MS);
  c.off.push(() => clearInterval(poll));
  kick(c, TABLES);
}

/** Stop syncing and close the local database. Unsent changes stay queued for the next start. */
export async function stopSync() {
  const c = ctx;
  if (!c) return;
  ctx = null;
  c.stopped = true;
  clearTimeout(c.flushTimer);
  clearTimeout(c.retryTimer);
  c.off.forEach((off) => off());
  if (c.channel) client().removeChannel(c.channel);
  closeChannel();
  closeDb();
}

/** Push and pull everything now. Resolves when the attempt ends; read onStatus for the outcome. */
export async function syncNow() {
  if (!ctx) return;
  ctx.attempt = 0;
  await kick(ctx, TABLES);
}

/** Put every refused change back in the queue. */
export async function retryFailed() {
  if (!ctx) return;
  await ctx.db.outbox.where('status').equals('failed').modify({ status: 'pending', error: null });
  await ctx.db.blobs.where('status').equals('failed').modify({ status: 'pending', error: null });
  await ctx.db.blobs.where('status').equals('delete_failed').modify({ status: 'delete', error: null });
  emitChange(['outbox']);
  await syncNow();
}

/** Drop one refused change and go back to the server's version. @param {number|string} seq from onStatus errors */
export async function discardFailed(seq) {
  if (!ctx) return;
  const { db } = ctx;
  if (typeof seq === 'string') { // an offer letter, listed by its path
    await db.blobs.delete(seq);
    emitChange(['outbox']);
    return;
  }
  const entry = await db.outbox.get(seq);
  if (entry?.status !== 'failed') return;
  if (entry.op === 'rpc') {
    await discardFailedRpc(entry);
  } else {
    await db.transaction('rw', db.table(entry.table), db.outbox, db.meta, async () => {
      await db.outbox.delete(seq);
      if (entry.isNew) {
        await db.table(entry.table).delete(entry.id);
      } else {
        await db.table(entry.table).update(entry.id, { updated_at: STALE });
        await resetCursors(db, [entry.table]);
      }
    });
    emitChange([entry.table, 'outbox']);
  }
  await syncNow();
}

/** Clear downloaded data and load it again. Changes that have not been sent are kept. */
export async function resetLocal() {
  const c = ctx;
  if (!c) return;
  await withLock(c, () => c.db.transaction('rw', c.db.tables, async () => {
    const keep = new Set();
    for (const e of await c.db.outbox.toArray()) {
      for (const { table, id } of e.op === 'rpc' ? e.touches : [e]) keep.add(rowKey(table, id));
    }
    for (const table of TABLES) {
      const ids = await c.db.table(table).toCollection().primaryKeys();
      await c.db.table(table).bulkDelete(ids.filter((id) => !keep.has(rowKey(table, id))));
    }
    await c.db.blobs.where('status').equals('done').delete();
    await c.db.meta.clear();
  }));
  emitChange([...TABLES, 'outbox']);
  await syncNow();
}

function scheduleFlush(c, delay) {
  clearTimeout(c.flushTimer);
  c.flushTimer = setTimeout(() => flush(c), delay);
}

async function flush(c) {
  if (!c.stopped && await hasWork(c)) kick(c);
}

async function hasWork(c) {
  try {
    const files = await c.db.blobs.where('status').anyOf('pending', 'delete').count();
    return files > 0 || planSteps(await c.db.outbox.orderBy('seq').toArray()).length > 0;
  } catch (err) {
    if (c.stopped) return false; // the database closed under a late timer
    throw err;
  }
}

/** Ask for a cycle that also pulls `tables`. Calls during a cycle share one follow-up cycle. */
function kick(c, tables = []) {
  for (const table of tables) c.pull.add(table);
  c.wanted = true;
  c.loop ??= (async () => {
    while (c.wanted && !c.stopped) {
      c.wanted = false;
      await attemptCycle(c);
    }
  })().finally(() => {
    c.loop = null;
    return publish(c);
  });
  return c.loop;
}

async function attemptCycle(c) {
  clearTimeout(c.retryTimer);
  if (!isConfigured()) {
    c.problem = { kind: 'server', message: 'Supabase is not configured yet. Changes stay on this device.' };
    return;
  }
  if (!navigator.onLine) return; // the online event starts the next one
  publish(c);
  const pulling = new Set(c.pull);
  c.pull.clear();
  try {
    await withLock(c, () => runCycle(c, pulling));
    if (c.stopped) return;
    c.problem = null;
    c.attempt = 0;
    if (pulling.size === TABLES.length) c.lastFullPull = Date.now();
    await setMeta(c.db, 'lastSyncedAt', new Date().toISOString());
    emitChange(['sync']);
    listenForChanges(c);
    if (await hasWork(c)) scheduleFlush(c, FLUSH_MS);
  } catch (err) {
    if (c.stopped) return;
    pulling.forEach((t) => c.pull.add(t));
    if (!(err instanceof SyncStop)) console.error('Sync failed', err);
    c.problem = { kind: err instanceof SyncStop ? err.kind : 'server', message: storageError(err).message };
    // Signing in again restarts an auth failure; anything else is worth another try.
    if (c.problem.kind !== 'auth') c.retryTimer = setTimeout(() => kick(c), backoffMs(c.attempt++));
  }
}

/** One cycle at a time across this user's tabs. */
function withLock(c, fn) {
  if (!navigator.locks) return fn(); // no lock support: a second tab only repeats idempotent work
  return navigator.locks.request(`athlete-os-sync-${c.userId}`, () => (c.stopped ? undefined : fn()));
}

/** Realtime is only a hint that a table changed; the rows still arrive through a pull. */
function listenForChanges(c) {
  if (c.channel) return;
  let timer = null;
  c.off.push(() => clearTimeout(timer));
  const nudge = async ({ table, new: row }) => {
    if (c.stopped || !TABLES.includes(table)) return;
    const local = row?.id && await c.db.table(table).get(row.id).catch(() => null);
    if (local && timestampMicros(local.updated_at) === timestampMicros(row.updated_at)) return; // our own write
    c.pull.add(table);
    clearTimeout(timer);
    timer = setTimeout(() => kick(c), 400);
  };
  c.channel = client().channel(`rows-${c.userId}`)
    .on('postgres_changes', { event: '*', schema: 'public' }, nudge)
    .subscribe((state) => {
      const wasLive = c.live;
      c.live = state === 'SUBSCRIBED';
      // Whatever happened while the socket was down was not announced.
      if (c.live && !wasLive && !c.stopped) kick(c, TABLES);
    });
}
