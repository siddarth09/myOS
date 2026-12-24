/** Export and import of all local data as JSON. */
import { getDb, currentUserId } from './local.js';
import { emitChange } from './bus.js';
import { TABLES } from './tables.js';
import { buildExport, rewriteImport, validateImport } from './transfer-core.js';
import { nextEditedAt } from './sync-core.js';
import { withDefaults } from './schema.js';
import { enqueueRow } from './write.js';

/** Every row on this device, including soft-deleted ones, plus the schema version. */
export async function exportJson() {
  const db = getDb();
  const tables = await db.transaction('r', TABLES.map((t) => db.table(t)), async () => {
    const out = {};
    for (const table of TABLES) out[table] = await db.table(table).toArray();
    return out;
  });
  return buildExport(currentUserId(), tables, new Date().toISOString());
}

/** @returns {{ ok: boolean, error?: string, counts: Record<string, number> }} */
export const previewImport = (obj) => validateImport(obj);

/**
 * Write every row in the file over the current data, and queue it for sync. Rows that are not in
 * the file are left alone. Throws when the file is invalid; nothing is written then.
 */
export async function importJson(obj) {
  const { ok, error } = validateImport(obj);
  if (!ok) throw new Error(error);
  const db = getDb();
  const at = new Date().toISOString();
  const tables = rewriteImport(obj, currentUserId(), at);
  await db.transaction('rw', [...TABLES.map((t) => db.table(t)), db.outbox], async () => {
    if (!(await db.settings.count())) throw new Error('Your data is still loading. Try again in a moment.');
    for (const [table, rows] of Object.entries(tables)) {
      const locals = await db.table(table).bulkGet(rows.map((r) => r.id));
      for (const [i, row] of rows.entries()) {
        const local = locals[i];
        // The gate log is append-only.
        if (table === 'gate_events' && local) continue;
        const editedAt = nextEditedAt(local, Date.parse(at));
        const next = withDefaults(table, { deleted_at: null, ...row, edited_at: editedAt, updated_at: editedAt });
        await db.table(table).put(next);
        await enqueueRow(db, table, next, { isNew: !local, op: next.deleted_at ? 'delete' : 'upsert', queuedAt: at });
      }
    }
  });
  emitChange([...TABLES, 'outbox']);
}
