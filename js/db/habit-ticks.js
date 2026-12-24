/**
 * Ticks the seeded habits a log completes, in the same transaction as the log. Only repo.save and
 * repo.saveMany call it: rows that arrive by sync or from an import file never tick anything here.
 */
import { AUTO_HABITS, autoCount } from '../core/auto-habits.js';
import { gateOpen } from '../core/gate.js';
import { isHabitScheduled } from '../core/streaks.js';
import { deterministicId } from '../util/id.js';
import { today } from './clock.js';
import { naturalId } from './schema.js';

/** Tables the transaction has to include when saving to `table`. */
export function tickScope(table) {
  const rules = AUTO_HABITS[table];
  if (!rules) return [];
  return ['habits', 'habit_checks', 'offers', 'settings', ...rules.flatMap((r) => (r.sources ?? []).map(([source]) => source))];
}

/**
 * @param {object} db @param {string} userId @param {string} table
 * @param {object} row as saved @param {object} [before] as it was
 * @returns {Promise<object[]>} habit_checks rows to save
 */
export async function ticksFor(db, userId, table, row, before) {
  const out = [];
  for (const rule of AUTO_HABITS[table] ?? []) {
    const date = row[rule.dateField];
    if (!date || date > today()) continue;
    const habit = await db.habits.get(deterministicId(userId, 'habits', rule.habit));
    if (!habit || habit.deleted_at || !habit.active || !isHabitScheduled(habit, date)) continue;
    // History imported from a bank must not make a habit look older than it is.
    if (date < String(habit.created_at ?? '').slice(0, 10)) continue;
    const [settings] = await db.settings.toArray();
    if (habit.gated_by_offer && !gateOpen({ offers: await db.offers.toArray(), settings })) continue;
    const check = await db.habit_checks.get(naturalId(userId, 'habit_checks', { habit_id: habit.id, date }));
    const others = [];
    for (const [source, dateField] of rule.sources ?? []) {
      const rows = source === 'meals' || source === 'water_logs' ? await db.table(source).where('date').equals(date).toArray() : await db.table(source).toArray();
      others.push(...rows.filter((r) => !r.deleted_at && r[dateField] === date && r.id !== row.id));
    }
    const count = autoCount(rule, { row, before, others, settings, target: Number(habit.target_per_day) || 1, count: check && !check.deleted_at ? Number(check.count) : 0 });
    if (count !== null) out.push({ habit_id: habit.id, date, count });
  }
  return out;
}
