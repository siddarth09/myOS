/**
 * IndexedDB store. One database per user, so a second account on the same browser can neither
 * see nor push the first one's data, and the first one's unsent changes survive.
 */
import { Dexie } from '../vendor.js';
import { TABLES } from './tables.js';

/** Extra indexes. Columns not listed here are filtered in memory. */
const INDEXES = {
  application_events: 'application_id',
  runs: 'date',
  run_plan_sessions: 'date, race_id',
  trek_plan_sessions: 'date, trek_id',
  workouts: 'date',
  workout_sets: 'workout_id',
  body_metrics: 'date',
  meditation_sessions: 'date',
  trainer_sessions: 'date',
  journal_entries: 'date',
  sleep_logs: 'date',
  step_logs: 'date',
  health_days: 'date',
  transactions: 'date',
  savings_contributions: 'date, savings_goal_id',
  meals: 'date',
  water_logs: 'date',
  habit_checks: 'date, habit_id',
  daily_scores: 'date',
  weekly_reviews: 'week_start',
};

let current = null;

/**
 * Open (or switch to) a user's database.
 * @param {string} userId
 */
export async function openDb(userId) {
  if (current?.userId === userId) return current.db;
  closeDb();
  const db = new Dexie(`athlete-os-${userId}`);
  // A schema change adds the next db.version() below; never edit a released version.
  db.version(1).stores({
    ...Object.fromEntries(TABLES.filter((table) => !['step_logs', 'health_days'].includes(table)).map((table) => [table, INDEXES[table] ? `id, ${INDEXES[table]}` : 'id'])),
    // One entry per write: { seq, table, id, op, row, isNew, needsGate, omit, status, error, queued_at } or { op: 'rpc', rpc, touches, undo }.
    outbox: '++seq, [table+id], status',
    blobs: 'path, status',
    meta: 'key',
  });
  db.version(2).stores({ step_logs: 'id, date' });
  db.version(3).stores({ health_days: 'id, date' });
  current = { userId, db };
  await db.open();
  return db;
}

export function closeDb() {
  current?.db.close();
  current = null;
}

/** The open database. Throws before sign-in. */
export function getDb() {
  if (!current) throw new Error('Sign in first.');
  return current.db;
}

export function currentUserId() {
  if (!current) throw new Error('Sign in first.');
  return current.userId;
}

export const isOpen = () => current !== null;

/** True when a column can be answered from an index. */
export const hasIndex = (table, column) => column === 'id' || (INDEXES[table] ?? '').split(', ').includes(column);

export async function getMeta(db, key) {
  return (await db.meta.get(key))?.value;
}

export const setMeta = (db, key, value) => db.meta.put({ key, value });
