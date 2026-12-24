/** The decisions of the sync engine as pure functions, so they run under node --test. */
import { TABLES, GATED_TABLES } from './tables.js';
import { toWire } from './schema.js';

export const rowKey = (table, id) => `${table}/${id}`;

/** RPCs that open the gate for the rows queued after them. */
export const opensGate = (rpc) => rpc.name === 'confirm_offer' || (rpc.name === 'set_manual_unlock' && rpc.args.p_on === true);

/** What an RPC is about. After one fails, later ones on the same subject wait for it. */
export function rpcSubject(rpc) {
  if (rpc.name === 'confirm_offer') return `offer:${rpc.args.p_offer.id}`;
  if (rpc.name === 'revoke_offer') return `offer:${rpc.args.p_offer_id}`;
  return rpc.name;
}

/** Merge two queued writes of one row: the later snapshot, still "new" if either was. */
export function mergeEntries(older, newer) {
  return {
    ...newer,
    isNew: Boolean(older.isNew || newer.isNew),
    omit: (newer.omit ?? []).filter((col) => (older.omit ?? []).includes(col)),
    seqs: [...(older.seqs ?? [older.seq]), ...(newer.seqs ?? [newer.seq])],
  };
}

/**
 * Turn the outbox into ordered steps. RPCs are barriers: rows on either side never cross them.
 * Within a segment each row is sent once, as its latest snapshot.
 *
 * A failed gate-opening RPC does not stop everything. Rows that need the gate open are held (they
 * stay queued), while unrelated rows carry on.
 * @param {object[]} entries in seq order
 * @returns {({ type: 'rows', rows: object[] } | { type: 'rpc', entry: object })[]}
 */
export function planSteps(entries) {
  const steps = [];
  const heldRows = new Set();
  const heldSubjects = new Set();
  let holdGated = false;
  let segment = new Map();
  const endSegment = () => {
    if (segment.size) steps.push({ type: 'rows', rows: [...segment.values()] });
    segment = new Map();
  };

  for (const entry of entries) {
    if (entry.op === 'rpc') {
      const subject = rpcSubject(entry.rpc);
      if (entry.status === 'failed' || heldSubjects.has(subject)) {
        heldSubjects.add(subject);
        if (opensGate(entry.rpc)) holdGated = true;
        continue;
      }
      endSegment();
      steps.push({ type: 'rpc', entry });
      continue;
    }
    if (entry.status === 'failed') continue;
    const key = rowKey(entry.table, entry.id);
    if (holdGated && GATED_TABLES.includes(entry.table)
      && ((entry.isNew && entry.needsGate !== false) || heldRows.has(key))) {
      heldRows.add(key);
      continue;
    }
    const older = segment.get(key);
    segment.set(key, older ? mergeEntries(older, entry) : { ...entry, seqs: [entry.seq] });
  }
  endSegment();
  return steps;
}

/**
 * Split one segment into upsert batches: tables in foreign-key order, and only rows with the same
 * columns together, because PostgREST would fill a column missing from one row with its default.
 * @returns {{ table: string, items: { entry: object, wire: object }[] }[]}
 */
export function planBatches(rows, size = 200) {
  const batches = [];
  for (const table of TABLES) {
    const groups = new Map();
    for (const entry of rows) {
      if (entry.table !== table) continue;
      const wire = toWire(table, entry.row, entry.omit);
      const shape = Object.keys(wire).sort().join();
      if (!groups.has(shape)) groups.set(shape, []);
      groups.get(shape).push({ entry, wire });
    }
    for (const items of groups.values()) {
      for (let i = 0; i < items.length; i += size) batches.push({ table, items: items.slice(i, i + size) });
    }
  }
  return batches;
}

/** Every row with local changes the server has not confirmed, including rows a queued RPC touched. */
export function pendingKeys(entries) {
  const keys = new Set();
  for (const entry of entries) {
    if (entry.op === 'rpc') entry.touches.forEach(({ table, id }) => keys.add(rowKey(table, id)));
    else keys.add(rowKey(entry.table, entry.id));
  }
  return keys;
}

/** Postgres timestamps carry microseconds and drop trailing zeros, so they do not compare as text. */
export function timestampMicros(ts) {
  const fraction = /\.(\d+)/.exec(ts)?.[1] ?? '';
  return Math.floor(Date.parse(ts) / 1000) * 1e6 + Number(fraction.slice(0, 6).padEnd(6, '0'));
}

/**
 * Should a pulled row replace the local one? Only when nothing local is waiting to be sent: the
 * server has already settled edited_at conflicts, so its newest version is the truth.
 */
export function shouldApplyRemote(local, remote, isPending) {
  if (isPending) return false;
  if (!local) return true;
  return timestampMicros(remote.updated_at) > timestampMicros(local.updated_at);
}

/** Marks a local row as replaceable by whatever the server has. */
export const STALE = '1970-01-01T00:00:00.000Z';

/**
 * Where a pull starts. Rows get their updated_at just before commit, so a slow transaction can
 * appear behind the cursor; until the cursor is `settled` the pull re-reads a small window.
 */
export function pullStart(cursor, overlapMs) {
  if (!cursor) return null;
  if (cursor.settled) return { at: cursor.at, id: cursor.id };
  return { at: new Date(Date.parse(cursor.at) - overlapMs).toISOString(), id: null };
}

/** The cursor after a complete pull. `last` is the last row seen, in (updated_at, id) order. */
export function nextCursor(cursor, last, startedMs, overlapMs) {
  if (!last) return cursor ?? null;
  if (cursor && cursor.at === last.updated_at && cursor.id === last.id) {
    return { ...cursor, settled: cursor.settled || startedMs - cursor.seenMs > overlapMs };
  }
  return { at: last.updated_at, id: last.id, seenMs: startedMs, settled: false };
}

/** PostgREST filter for "after this (updated_at, id)". */
export function afterFilter({ at, id }) {
  return id ? `updated_at.gt."${at}",and(updated_at.eq."${at}",id.gt.${id})` : `updated_at.gte."${at}"`;
}

/**
 * Goal changes that follow the gate, as in SQL private.sync_goals_to_gate. Opening wakes sealed
 * goals only, so a paused one stays paused; closing seals active and paused ones. Done never changes.
 */
export function goalPatches(goals, open, at) {
  const status = open ? 'active' : 'sealed';
  const from = open ? ['sealed'] : ['active', 'paused'];
  return goals
    .filter((g) => g.gated_by_offer && !g.deleted_at && from.includes(g.status))
    .map((g) => ({ id: g.id, patch: { status, ...(open && { unlocked_at: at }) } }));
}

/** The next edit time for a row: now, but never at or before the version being edited (slow clocks). */
export function nextEditedAt(existing, nowMs = Date.now()) {
  const previous = existing?.edited_at ? Date.parse(existing.edited_at) : 0;
  return new Date(Math.max(nowMs, previous + 1)).toISOString();
}
