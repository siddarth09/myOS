/**
 * What the data layer knows about columns: local defaults (mirroring the SQL defaults, so an
 * offline row looks the same before and after its first sync), numeric types, generated
 * columns, and natural keys. Pure; no Dexie or network.
 */
import { deterministicId } from '../util/id.js';

/** Bumped with every migration that changes a table. Stamped into JSON exports. */
export const SCHEMA_VERSION = 3;

/** Column defaults applied to new rows, and to explicit nulls in not-null columns. */
export const DEFAULTS = {
  settings: {
    timezone: 'America/New_York', units: 'km', protein_target_g: 110, water_target_ml: 3000, weekly_app_target: 10,
    weekly_outreach_target: 5, base_weekly_km: 15, long_run_km: 8, manual_unlock: false, ai_extraction: false,
    cold_after_days: 21,
  },
  goals: { gated_by_offer: true, status: 'sealed', progress_pct: 0 },
  companies: { tier: 2, is_humanoid: false },
  applications: { status: 'applied' },
  offers: { currency: 'USD' },
  outreach: { replied: false },
  bikes: { currency: 'USD', pros: [], cons: [], shortlisted: false },
  races: { name: 'BAA Half Marathon', race_date: '2027-11-07', kind: 'half' },
  treks: { name: 'Everest Base Camp', window_start: '2027-12-01', window_end: '2027-12-31', currency: 'USD' },
  trek_plan_sessions: { completed: false },
  checklist_items: { done: false, sort: 0 },
  workouts: { kind: 'gym' },
  workout_sets: { set_no: 1 },
  trainer_sessions: { kind: 'individual' },
  categories: { sort: 0 },
  savings_goals: { currency: 'USD' },
  quick_meals: { ingredients: [], tags: [] },
  habits: { schedule: 'daily', target_per_day: 1, active: true, gated_by_offer: false, sort: 0 },
  habit_checks: { count: 1 },
};

const INTEGER = new Set([
  'protein_target_g', 'water_target_ml', 'weekly_app_target', 'weekly_outreach_target', 'tier', 'rating', 'goal_time_s',
  'week_no', 'duration_s', 'effort', 'sort', 'set_no', 'reps', 'resting_hr', 'quality', 'mood', 'ml', 'target_per_day', 'count', 'steps', 'cold_after_days',
  'avg_hr', 'max_hr', 'zone_min', 'floors', 'active_zone_min', 'light_min', 'moderate_min', 'vigorous_min', 'zone_light_min', 'zone_moderate_min', 'zone_vigorous_min',
  'zone_peak_min', 'sleep_deep_min', 'sleep_rem_min', 'sleep_light_min', 'sleep_awake_min', 'sleep_in_bed_min',
]);
const DECIMAL = new Set([
  'base_weekly_km', 'long_run_km', 'progress_pct', 'salary_amount', 'price', 'price_paid', 'target_km', 'target_pace_s_per_km',
  'distance_km', 'pace_s_per_km', 'budget_target', 'duration_min', 'weight_kg', 'rpe', 'waist_cm', 'chest_cm', 'arm_cm',
  'thigh_cm', 'minutes', 'hours', 'monthly_budget', 'monthly_cap', 'amount', 'target_amount', 'monthly_contribution', 'protein_g', 'kcal', 'score',
  'elevation_m', 'active_kcal', 'total_kcal', 'hrv_ms', 'hrv_deep_ms', 'spo2_pct', 'spo2_low_pct', 'respiratory_rate', 'skin_temp_delta_c', 'vo2_max', 'run_vo2_max', 'body_fat_pct',
]);

/** Columns Postgres computes. Kept locally for the UI, never sent. */
const GENERATED = { runs: ['pace_s_per_km'] };

/**
 * Columns the gate RPCs also write. An ordinary edit from a device that has not seen the RPC yet
 * must not carry its old value back, so these are sent only when the edit itself changed them.
 */
export const RPC_COLUMNS = {
  settings: ['manual_unlock'],
  goals: ['status', 'unlocked_at'],
  offers: ['confirmed_at', 'revoked_at'],
  applications: ['status'],
  savings_goals: ['start_funding_on'],
};

/** Rows owned by a parent row; removing the parent removes them too. */
export const CHILDREN = {
  applications: [['application_events', 'application_id']],
  races: [['run_plan_sessions', 'race_id']],
  treks: [['trek_plan_sessions', 'trek_id']],
  workouts: [['workout_sets', 'workout_id']],
  habits: [['habit_checks', 'habit_id']],
  savings_goals: [['savings_contributions', 'savings_goal_id']],
};

/**
 * The deterministic id for rows with a natural key, or null for ordinary rows.
 * @param {string} userId @param {string} table @param {object} row
 */
export function naturalId(userId, table, row) {
  const key = {
    settings: () => 'settings',
    goals: () => row.key,
    savings_goals: () => row.key,
    habit_checks: () => row.habit_id && row.date && `${row.habit_id}:${row.date}`,
    daily_scores: () => row.date,
    step_logs: () => row.date,
    health_days: () => row.date,
    weekly_reviews: () => row.week_start,
  }[table]?.();
  return key ? deterministicId(userId, table, key) : null;
}

function toNumber(value, integer) {
  if (value === null || value === undefined || value === '') return value === '' ? null : value;
  const n = Number(value);
  if (!Number.isFinite(n)) return value; // let the server name the problem
  return integer ? Math.round(n) : n;
}

/** Numeric columns as numbers, whether they came from a form, a file, or PostgREST. */
export function normaliseRow(table, row) {
  const out = {};
  for (const [col, value] of Object.entries(row)) {
    if (value === undefined) continue;
    if (INTEGER.has(col)) out[col] = toNumber(value, true);
    else if (DECIMAL.has(col)) out[col] = toNumber(value, false);
    else out[col] = value;
  }
  if (table === 'runs' && 'distance_km' in out && 'duration_s' in out) {
    out.pace_s_per_km = out.distance_km > 0 && out.duration_s !== null
      ? Math.round((out.duration_s / out.distance_km) * 10) / 10 : null;
  }
  return out;
}

/** Fill missing and null values that have a not-null default. */
export function withDefaults(table, row) {
  const out = { ...row };
  for (const [col, value] of Object.entries(DEFAULTS[table] ?? {})) {
    if (out[col] === undefined || out[col] === null) out[col] = structuredClone(value);
  }
  return out;
}

/** The row as sent to PostgREST: no generated or local-only (`_x`) columns, minus `omit`. */
export function toWire(table, row, omit = []) {
  const skip = new Set([...(GENERATED[table] ?? []), ...omit, 'updated_at']);
  return Object.fromEntries(Object.entries(row).filter(([col, v]) => v !== undefined && !skip.has(col) && !col.startsWith('_')));
}
