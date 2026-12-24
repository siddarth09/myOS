/** Habit arithmetic over loaded rows. No DOM. */
import { currentStreak, isHabitScheduled, longestStreak } from '../../core/streaks.js';
import { addDays, endOfMonth, rangeDays, startOfMonth, today as dayIn } from '../../util/dates.js';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Display order: the week starts on Monday. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** 'Every day', 'Weekdays' or 'Mon, Wed, Fri'. */
export function scheduleText({ schedule }) {
  if (schedule === 'weekdays') return 'Weekdays';
  if (!Array.isArray(schedule?.days)) return 'Every day';
  const days = schedule.days.map(Number);
  return days.length === 7 ? 'Every day' : WEEK_ORDER.filter((d) => days.includes(d)).map((d) => DAY_SHORT[d]).join(', ');
}

/** The day a habit began. A seeded row is stamped midnight UTC of its local day, so that date is taken as written. */
function startDay(habit, timezone, firstCheck) {
  const stamp = String(habit.created_at ?? '');
  const created = /T00:00:00(\.0+)?(Z|\+00(:00)?)$/.test(stamp) ? stamp.slice(0, 10) : dayIn(timezone, new Date(stamp));
  return firstCheck && firstCheck < created ? firstCheck : created;
}

const share = (count, target) => Math.min(1, count / target);

/**
 * Everything the page shows about one habit.
 * @returns {{habit: object, countOn: (iso: string) => number, fraction: (iso: string) => number, due: (iso: string) => boolean,
 *   start: string, current: number, longest: number, month: {done: number, scheduled: number}}}
 */
export function habitRecord(habit, checks, todayIso, timezone) {
  const counts = new Map(checks.filter((c) => c.count > 0).map((c) => [c.date, c.count]));
  const target = Math.max(1, Number(habit.target_per_day) || 1);
  const dates = [...counts].filter(([, n]) => n >= target).map(([iso]) => iso);
  const isScheduled = (iso) => isHabitScheduled(habit, iso);
  const start = startDay(habit, timezone, [...counts.keys()].sort()[0]);
  const countOn = (iso) => counts.get(iso) ?? 0;
  const fraction = (iso) => share(countOn(iso), target);
  const due = (iso) => iso >= start && iso <= todayIso && isScheduled(iso);
  const recent = rangeDays(addDays(todayIso, -29), todayIso).filter(due);
  return {
    habit, target, start, countOn, fraction, due, isScheduled,
    current: currentStreak(dates, todayIso, { isScheduled }),
    longest: longestStreak(dates.filter((iso) => iso <= todayIso), { isScheduled }),
    month: { done: recent.filter((iso) => fraction(iso) === 1).length, scheduled: recent.length },
  };
}

/** Share of a day's scheduled habits done. */
export function dayTotal(records, iso) {
  const due = records.filter((r) => r.due(iso));
  return { done: due.filter((r) => r.fraction(iso) === 1).length, scheduled: due.length, fraction: due.length ? due.reduce((sum, r) => sum + r.fraction(iso), 0) / due.length : 0 };
}

/** Heatmap level 0 to 4; 4 is reserved for complete. */
export const heatLevel = (fraction) => (fraction >= 1 ? 4 : fraction > 0 ? Math.min(3, Math.ceil(fraction * 4)) : 0);

/** One line per month, newest first, as the text version of the overall heatmap. */
export function monthTotals(records, todayIso, fromIso) {
  const out = [];
  for (let month = startOfMonth(todayIso); month >= startOfMonth(fromIso); month = startOfMonth(addDays(month, -1))) {
    const last = endOfMonth(month) < todayIso ? endOfMonth(month) : todayIso;
    const days = rangeDays(month < fromIso ? fromIso : month, last).map((iso) => dayTotal(records, iso)).filter((d) => d.scheduled);
    if (days.length) out.push({ month, done: days.reduce((s, d) => s + d.done, 0), scheduled: days.reduce((s, d) => s + d.scheduled, 0), full: days.filter((d) => d.done === d.scheduled).length, days: days.length });
  }
  return out;
}

/** Order after moving one habit past its visible neighbour; hidden habits keep their places. @returns {{id: string, sort: number}[]} changed rows */
export function moveHabit(all, visibleIds, id, step) {
  const other = visibleIds[visibleIds.indexOf(id) + step];
  if (!other) return [];
  const order = all.map((x) => x.id);
  const [a, b] = [order.indexOf(id), order.indexOf(other)];
  [order[a], order[b]] = [order[b], order[a]];
  const before = new Map(all.map((x) => [x.id, x.sort]));
  return order.map((rowId, sort) => ({ id: rowId, sort })).filter((x) => before.get(x.id) !== x.sort);
}
