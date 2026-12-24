/** Per-goal progress, 0..100 (CLAUDE.md §8). */
import { addDays, diffDays } from '../util/dates.js';

const WINDOW_DAYS = 28;
const live = (rows) => (rows ?? []).filter((r) => !r.deleted_at);
const pct = (fraction) => Math.round(100 * Math.min(1, Math.max(0, fraction)));
const share = (part, whole) => (Number(whole) > 0 ? Math.min(1, Math.max(0, Number(part) || 0) / Number(whole)) : 0);

/** Distinct days within the last four weeks, today included. */
const recentDays = (days, todayIso) => {
  const from = addDays(todayIso, 1 - WINDOW_DAYS);
  return [...new Set(days)].filter((iso) => iso >= from && iso <= todayIso);
};

/** Value and name of each career stage; the second name is for when every application there has gone cold. */
const CAREER_STAGES = {
  offer: [60, 'Offer in hand', 'Offer in hand'], interview: [60, 'Interviewing', 'Interviewed'],
  screen: [30, 'Screening', 'Screened'], applied: [10, 'Applied', 'Applied'],
};

/**
 * Any application 10, screen 30, interview (or an unconfirmed offer) 60, confirmed offer 100, with the stage in words.
 * @param {{ applications: object[], gateOffer?: object|null }} o rows may carry `cold` from core/funnel.js
 * @returns {{ value: number, label: string }}
 */
export function careerStage({ applications, gateOffer }) {
  if (gateOffer) return { value: 100, label: 'Hired' };
  const rows = live(applications);
  if (!rows.length) return { value: 0, label: 'Not started' };
  const top = ['offer', 'interview', 'screen'].find((status) => rows.some((a) => a.status === status)) ?? 'applied';
  const [value, now, before] = CAREER_STAGES[top];
  return { value, label: rows.some((a) => a.status === top && !a.cold) ? now : before };
}

export const careerProgress = (state) => careerStage(state).value;

/** Research 20, shortlist 30, savings 40, purchase 10. Buying the bike completes the goal whatever was saved. */
export function bikeProgress({ bikes, savedAmount, targetAmount, purchased }) {
  if (purchased) return 100;
  const rows = live(bikes);
  const shortlisted = rows.filter((b) => b.shortlisted).length;
  return pct(0.2 * share(rows.length, 3) + 0.3 * share(shortlisted, 2) + 0.4 * share(savedAmount, targetAmount));
}

/**
 * Share of the whole plan's runs completed, up to 90; the race makes it 100.
 * Rest and cross days have no run to log, so they do not count.
 */
export function halfProgress({ sessions, raceDone }) {
  if (raceDone) return 100;
  const runs = live(sessions).filter((s) => !['rest', 'cross', 'race'].includes(s.kind));
  return pct(0.9 * share(runs.filter((s) => s.completed_run_id).length, runs.length));
}

/** Training 50, checklists 25, savings 25. */
export function ebcProgress({ sessions, checklist, savedAmount, targetAmount }) {
  const training = live(sessions).filter((s) => s.kind !== 'rest');
  const items = live(checklist);
  return pct(
    0.5 * share(training.filter((s) => s.completed).length, training.length)
    + 0.25 * share(items.filter((i) => i.done).length, items.length)
    + 0.25 * share(savedAmount, targetAmount),
  );
}

/** Four-week adherence: 3 workout days a week and daily meditation, weighted equally. */
export function fitnessMindProgress({ workouts, meditations, todayIso }) {
  const perWeek = [0, 0, 0, 0];
  for (const iso of recentDays(live(workouts).map((w) => w.date), todayIso)) {
    perWeek[Math.floor(diffDays(iso, todayIso) / 7)]++;
  }
  const workoutShare = perWeek.reduce((sum, n) => sum + Math.min(3, n), 0) / 12;
  const mindShare = recentDays(live(meditations).map((m) => m.date), todayIso).length / WINDOW_DAYS;
  return pct((workoutShare + mindShare) / 2);
}

/** Four-week share of days with expenses logged, protein hit, and habits at 80% or better. */
export function lifeAdminProgress({ expenseDays, proteinHitDays, habitDays, todayIso }) {
  const goodHabitDays = (habitDays ?? []).filter((d) => d.fraction >= 0.8).map((d) => d.date);
  const total = [expenseDays ?? [], proteinHitDays ?? [], goodHabitDays]
    .reduce((sum, days) => sum + recentDays(days, todayIso).length, 0);
  return pct(total / (3 * WINDOW_DAYS));
}
