/** Export file format and import checks. Pure. */
import { TABLES } from './tables.js';
import { SCHEMA_VERSION, naturalId, normaliseRow } from './schema.js';
import { checkFood } from '../core/diet-guard.js';
import { deterministicId } from '../util/id.js';

const APP = 'athlete-os';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMN = /^[a-z][a-z0-9_]*$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** @param {string} userId @param {Record<string, object[]>} tables @param {string} exportedAt */
export const buildExport = (userId, tables, exportedAt) => (
  { app: APP, schema_version: SCHEMA_VERSION, exported_at: exportedAt, user_id: userId, tables }
);

/**
 * @param {unknown} obj parsed JSON
 * @returns {{ ok: boolean, error?: string, counts: Record<string, number> }}
 */
export function validateImport(obj) {
  const counts = {};
  const fail = (error) => ({ ok: false, error, counts });
  if (!isObject(obj) || obj.app !== APP || !isObject(obj.tables)) return fail('This is not an Athlete OS export file.');
  if (!Number.isInteger(obj.schema_version) || obj.schema_version < 1) return fail('The export has no valid schema version.');
  if (obj.schema_version > SCHEMA_VERSION) return fail('This export comes from a newer version of the app. Update the app first.');
  if (!UUID.test(obj.user_id ?? '')) return fail('The export does not say which account it came from.');
  for (const [table, rows] of Object.entries(obj.tables)) {
    if (!TABLES.includes(table)) return fail(`The export has an unknown table: ${table}.`);
    if (!Array.isArray(rows)) return fail(`"${table}" is not a list of rows.`);
    const seen = new Set();
    for (const [i, row] of rows.entries()) {
      const where = `${table}, row ${i + 1}`;
      if (!isObject(row)) return fail(`${where} is not a row.`);
      if (!UUID.test(row.id ?? '')) return fail(`${where} has no valid id.`);
      if (seen.has(row.id)) return fail(`${where} repeats an id.`);
      if (!Object.keys(row).every((col) => COLUMN.test(col))) return fail(`${where} has an invalid column name.`);
      seen.add(row.id);
      if (table === 'quick_meals') {
        const { ok, matches } = checkFood({ name: row.name, ingredients: row.ingredients });
        if (!ok) return fail(`${where} is not on your diet: ${matches.join(', ')}.`);
      }
    }
    counts[table] = rows.length;
  }
  return { ok: true, counts };
}

/**
 * Rows ready to write for the current user. A file from the same account keeps its ids. From
 * another account every id is remapped, because ids are unique across accounts.
 * @returns {Record<string, object[]>}
 */
export function rewriteImport(obj, userId, editedAt) {
  const foreign = obj.user_id !== userId;
  const ids = new Map();
  const remap = (id) => ids.get(id) ?? id;
  const out = {};
  for (const table of TABLES) {
    // Parents come first in TABLES, so natural keys that contain a parent id are already remapped.
    const rows = obj.tables[table] ?? [];
    if (foreign) {
      for (const row of rows) {
        const keyed = table === 'habit_checks' ? { ...row, habit_id: remap(row.habit_id) } : row;
        ids.set(row.id, naturalId(userId, table, keyed) ?? deterministicId(userId, 'import', row.id));
      }
    }
    if (rows.length) out[table] = rows;
  }
  for (const [table, rows] of Object.entries(out)) {
    out[table] = rows.map((row) => {
      const next = normaliseRow(table, { ...row, user_id: userId, edited_at: editedAt });
      if (!foreign) return next;
      for (const col of Object.keys(next)) if (col === 'id' || col.endsWith('_id')) next[col] = remap(next[col]);
      next.user_id = userId;
      // The letter file itself stays in the other account's private folder.
      if (table === 'offers') next.letter_path = null;
      return next;
    });
  }
  return out;
}
