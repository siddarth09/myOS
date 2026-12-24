/**
 * The only data API the UI uses. Reads come from IndexedDB; writes go to IndexedDB and the outbox,
 * so everything works offline. Changes the server refuses are reported by sync.js onStatus.
 */
import { gateOpen } from '../core/gate.js';
import { getDb, currentUserId, getMeta, hasIndex } from './local.js';
import { subscribe } from './bus.js';
import { naturalId } from './schema.js';
import { onLogged, removeRows, saveRows } from './write.js';
import { confirmOffer, revokeOffer, setManualUnlock } from './gate-actions.js';
import { discardOfferFile, extractOfferAI, offerFileUrl, saveOfferFile } from './files.js';
import { exportJson, importJson, previewImport } from './transfer.js';
import { resetLocal } from './sync.js';
import { today } from './clock.js';

export { DietError, GateError } from './errors.js';

const isBlank = (v) => v === null || v === undefined;

/** Blanks last in either direction. */
function compare(a, b, column, desc) {
  const [x, y] = [a[column], b[column]];
  if (isBlank(x) || isBlank(y)) return isBlank(x) - isBlank(y);
  const order = typeof x === 'string' && typeof y === 'string' ? (x < y ? -1 : x > y ? 1 : 0) : x - y;
  return desc ? -order : order;
}

/**
 * Rows that are not deleted. `from` and `to` are inclusive days on `dateField`. Without orderBy,
 * rows come in creation order.
 * @param {string} table
 * @param {{ where?: object, from?: string, to?: string, dateField?: string, orderBy?: string, desc?: boolean, limit?: number }} [query]
 * @returns {Promise<object[]>}
 */
async function list(table, { where = {}, from, to, dateField = 'date', orderBy, desc = false, limit } = {}) {
  const store = getDb().table(table);
  const conditions = Object.entries(where);
  const indexed = conditions.find(([col, val]) => hasIndex(table, col) && typeof val === 'string');
  let source = store;
  if (indexed) source = store.where(indexed[0]).equals(indexed[1]);
  else if ((from || to) && hasIndex(table, dateField)) source = store.where(dateField).between(from ?? '', to ?? '\uffff', true, true);

  const rows = (await source.toArray()).filter((row) => !row.deleted_at
    && conditions.every(([col, val]) => (row[col] ?? null) === (val ?? null))
    && (!from || (row[dateField] ?? '') >= from)
    && (!to || (!isBlank(row[dateField]) && row[dateField] <= to)));
  rows.sort((a, b) => (orderBy && compare(a, b, orderBy, desc)) || compare(a, b, 'created_at', desc));
  return limit === undefined ? rows : rows.slice(0, limit);
}

/** @returns {Promise<object|undefined>} */
async function get(table, id) {
  const row = id ? await getDb().table(table).get(id) : undefined;
  return row?.deleted_at ? undefined : row;
}

const first = async (table, where) => (await list(table, { where, limit: 1 }))[0];
const saveMany = (table, partials) => saveRows(table, partials, { tick: true });
const save = async (table, partial) => (await saveRows(table, [partial], { tick: true }))[0];

/** The settings row; undefined until a new device has loaded its data. */
const settings = () => first('settings');

/** Whether everything has been downloaded once. Until then rows are missing, so nothing may be computed from them and saved. */
const isLoaded = async () => Boolean(await getMeta(getDb(), 'loaded'));

async function updateSettings(patch) {
  const current = await settings();
  if (!current) throw new Error('Your data is still loading. Try again in a moment.');
  return save('settings', { ...patch, id: current.id });
}

async function gateState() {
  const [offers, row, goals] = await Promise.all([list('offers'), settings(), list('goals')]);
  const confirmed = offers.filter((o) => o.confirmed_at && !o.revoked_at);
  return { open: gateOpen({ offers, settings: row }), offers, settings: row, goals, offer: confirmed.at(-1) ?? null };
}

/** Set how many times a habit was done on a day. 0 unchecks it. */
async function checkHabit(habitId, date, count = 1) {
  if (count > 0) return save('habit_checks', { habit_id: habitId, date, count });
  const id = naturalId(currentUserId(), 'habit_checks', { habit_id: habitId, date });
  await removeRows('habit_checks', [id]);
  return undefined;
}

/** Create or update the one row for a day (daily_scores) or a week (weekly_reviews). */
async function upsertByDate(table, partial) {
  const id = naturalId(currentUserId(), table, partial);
  if (!id) throw new Error(`${table} needs a date.`);
  return save(table, { ...partial, id, deleted_at: null });
}

export const repo = {
  list, get, first, save, saveMany,
  remove: (table, id) => removeRows(table, [id]),
  removeMany: removeRows,
  settings, isLoaded, updateSettings, gateState, checkHabit, upsertByDate,
  confirmOffer, revokeOffer, setManualUnlock,
  saveOfferFile, discardOfferFile, offerFileUrl, extractOfferAI,
  subscribe, onLogged,
  exportJson, previewImport, importJson, resetLocal, today,
};
