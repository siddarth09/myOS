/**
 * Which seeded habit does a log complete? Pure rules; db/habit-ticks.js applies them as the log is saved.
 *
 * A rule fires on the save that makes it true: a new practice, or the glass that reaches the water target.
 * Saving the same log again, or adding more once the target is met, does not fire it again, so a habit
 * unticked by hand stays unticked.
 */

/** Applications and outreach that make up the career habit when it is ticked once a day. */
const CAREER_PER_DAY = 2;

const isNew = (row, before, dateField, test = () => true) => test(row) && !(before && before[dateField] === row[dateField] && test(before));
const practice = (kind) => ({ row, before }) => isNew(row, before, 'date', (r) => r.kind === kind);

/** The day's total goes from below the target to at or above it with this save. */
function reaches(column, target) {
  return ({ row, before, others, settings }) => {
    const goal = Number(settings?.[target]) || 0;
    if (goal <= 0) return false;
    const rest = others.reduce((sum, r) => sum + (Number(r[column]) || 0), 0);
    const was = before?.date === row.date ? Number(before[column]) || 0 : 0;
    return rest + was < goal && rest + (Number(row[column]) || 0) >= goal;
  };
}

const sent = (dateField) => ({ row, before, others, target }) => {
  if (!isNew(row, before, dateField)) return false;
  // One tick per message when the habit counts them itself; one for the pair when it does not.
  return target > 1 || others.length + 1 === CAREER_PER_DAY;
};

/**
 * By table: the seeded habit's name, the column with the day, and the rows of that day the rule adds up.
 * `sources` lists [table, dateField] of those rows.
 */
export const AUTO_HABITS = {
  meditation_sessions: [
    { habit: 'Morning meditation', dateField: 'date', test: practice('morning_meditation') },
    { habit: 'Evening cleaning', dateField: 'date', test: practice('evening_cleaning') },
  ],
  sleep_logs: [{ habit: 'Sleep 7+ h', dateField: 'date', test: ({ row, before }) => isNew(row, before, 'date', (r) => Number(r.hours) >= 7) }],
  meals: [{ habit: 'Protein target hit', dateField: 'date', sources: [['meals', 'date']], whole: true, test: reaches('protein_g', 'protein_target_g') }],
  water_logs: [{ habit: '3 L water', dateField: 'date', sources: [['water_logs', 'date']], whole: true, test: reaches('ml', 'water_target_ml') }],
  transactions: [{ habit: 'Log expenses', dateField: 'date', test: ({ row, before }) => isNew(row, before, 'date', (r) => r.kind === 'expense') }],
  applications: [{ habit: '2 applications or outreach messages', dateField: 'applied_on', sources: [['applications', 'applied_on'], ['outreach', 'sent_on']], test: sent('applied_on') }],
  outreach: [{ habit: '2 applications or outreach messages', dateField: 'sent_on', sources: [['applications', 'applied_on'], ['outreach', 'sent_on']], test: sent('sent_on') }],
};

/**
 * The habit's new count for the day, or null to leave it alone. Never lower than it was.
 * @param {object} rule from AUTO_HABITS
 * @param {{ row: object, before?: object, others?: object[], settings?: object, target?: number, count?: number }} o
 *   before: the row as it was, when this save edits one. others: the day's other rows from the rule's sources.
 *   target: the habit's target_per_day. count: its count that day so far.
 */
export function autoCount(rule, { row, before, others = [], settings, target = 1, count = 0 }) {
  if (row.deleted_at || !row[rule.dateField] || count >= target) return null;
  if (!rule.test({ row, before: before?.deleted_at ? undefined : before, others, settings, target })) return null;
  return rule.whole ? target : count + 1;
}
