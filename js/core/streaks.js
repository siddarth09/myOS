import { addDays, weekday, diffDays } from '../util/dates.js';

/**
 * Consecutive scheduled days done, ending today. Today still being open does not break the streak,
 * and days the habit is not scheduled for are skipped (neither counted nor breaking).
 * @param {string[]} dates days done
 * @param {string} todayIso
 * @param {{ isScheduled?: (iso: string) => boolean }} [options]
 */
export function currentStreak(dates, todayIso, { isScheduled = () => true } = {}) {
  const done = new Set(dates.filter((iso) => iso <= todayIso));
  if (!done.size) return 0;
  const first = [...done].reduce((a, b) => (a < b ? a : b));
  let streak = 0;
  for (let day = todayIso; day >= first; day = addDays(day, -1)) {
    if (!isScheduled(day)) continue;
    if (done.has(day)) streak++;
    else if (day !== todayIso) break;
  }
  return streak;
}

/** Longest run of scheduled days done. */
export function longestStreak(dates, { isScheduled = () => true } = {}) {
  const days = [...new Set(dates)].sort();
  if (!days.length) return 0;
  const done = new Set(days);
  const span = diffDays(days[0], days.at(-1));
  let best = 0;
  let run = 0;
  for (let i = 0; i <= span; i++) {
    const day = addDays(days[0], i);
    if (!isScheduled(day)) continue;
    run = done.has(day) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/** Schedule is 'daily', 'weekdays' or { days: [0..6] } with 0 = Sunday. No schedule means daily. */
export function isHabitScheduled(habit, iso) {
  const schedule = habit?.schedule ?? 'daily';
  const day = weekday(iso);
  if (schedule === 'weekdays') return day >= 1 && day <= 5;
  if (Array.isArray(schedule?.days)) return schedule.days.map(Number).includes(day);
  return true;
}
