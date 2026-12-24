/** Workout arithmetic. No DOM. */
import { formatNumber } from '../../util/format.js';

/** Reps above this make a one-rep-max estimate unreliable, so those sets are left out of it. */
export const EPLEY_MAX_REPS = 12;

export const exerciseKey = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const has = (v) => v !== null && v !== undefined && v !== '';

/** Epley: weight × (1 + reps ÷ 30). One rep is the weight itself. @returns {number|null} */
export function estimateMax(weightKg, reps) {
  if (!(weightKg > 0) || !(reps >= 1) || reps > EPLEY_MAX_REPS) return null;
  return reps === 1 ? Number(weightKg) : weightKg * (1 + reps / 30);
}

export const kg = (n) => `${formatNumber(n, 2)}\u00a0kg`;

/** Sets of one workout grouped by exercise, in the order they were entered. */
export function byExercise(sets) {
  const groups = new Map();
  for (const set of [...sets].sort((a, b) => a.set_no - b.set_no)) {
    const key = exerciseKey(set.exercise);
    if (!groups.has(key)) groups.set(key, { key, name: set.exercise, sets: [] });
    groups.get(key).sets.push(set);
  }
  return [...groups.values()];
}

/** '60 kg × 8, 8, 7' with a new weight named only when it changes. Timed and carried sets have a weight and no reps. */
export function setsText(sets) {
  const runs = [];
  for (const { weight_kg: weight, reps } of sets) {
    const w = weight > 0 ? Number(weight) : 0;
    if (runs.at(-1)?.w !== w) runs.push({ w, reps: [] });
    runs.at(-1).reps.push(has(reps) ? String(reps) : '–');
  }
  return runs.map(({ w, reps }) => (w ? (reps.every((r) => r === '–') ? `${kg(w)}${reps.length > 1 ? `, ${reps.length} sets` : ''}` : `${kg(w)}\u00a0×\u00a0${reps.join(', ')}`) : `${reps.join(', ')} reps`)).join('; ');
}

/**
 * Records per exercise, most recently trained first.
 * @param {object[]} workouts @param {object[]} sets
 * @returns {Array<{key: string, name: string, last: string, heaviest: {weight: number, reps: number|null, date: string}|null,
 *   best: {value: number, weight: number, reps: number, date: string}|null, mostReps: {reps: number, date: string}|null}>}
 */
export function personalRecords(workouts, sets) {
  const dates = new Map(workouts.map((w) => [w.id, w.date]));
  const out = new Map();
  const rows = sets.filter((s) => dates.has(s.workout_id)).map((s) => ({ ...s, date: dates.get(s.workout_id) })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const s of rows) {
    const key = exerciseKey(s.exercise);
    if (!key || s.reps === 0) continue; // a failed attempt is not a record
    const pr = out.get(key) ?? { key, heaviest: null, best: null, mostReps: null };
    Object.assign(pr, { name: s.exercise, last: s.date });
    const weight = Number(s.weight_kg) || 0;
    if (weight > 0 && (!pr.heaviest || weight > pr.heaviest.weight || (weight === pr.heaviest.weight && (s.reps ?? 0) > (pr.heaviest.reps ?? 0)))) pr.heaviest = { weight, reps: s.reps, date: s.date };
    const value = estimateMax(weight, s.reps);
    if (value && (!pr.best || value > pr.best.value + 1e-9)) pr.best = { value, weight, reps: s.reps, date: s.date };
    if (s.reps > 0 && (!pr.mostReps || s.reps > pr.mostReps.reps)) pr.mostReps = { reps: s.reps, date: s.date };
    out.set(key, pr);
  }
  return [...out.values()].sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : a.name.localeCompare(b.name)));
}

/** Exercises whose heaviest weight went up between two sets of records. First-ever entries are not records. */
export function newRecords(before, after) {
  const old = new Map(before.map((r) => [r.key, r]));
  return after.filter((r) => r.heaviest && old.get(r.key)?.heaviest && r.heaviest.weight > old.get(r.key).heaviest.weight);
}

/** For the editor: each known exercise with the sets from the last workout that had it, leaving one workout out. */
export function lastSets(workouts, sets, exceptId) {
  const dates = new Map(workouts.filter((w) => w.id !== exceptId).map((w) => [w.id, w]));
  const out = new Map();
  for (const s of sets) {
    const w = dates.get(s.workout_id);
    if (!w) continue;
    const key = exerciseKey(s.exercise);
    const known = out.get(key);
    const newer = !known || w.date > known.date || (w.date === known.date && w.created_at > known.createdAt);
    if (newer && known?.workoutId !== w.id) out.set(key, { name: s.exercise, date: w.date, createdAt: w.created_at, workoutId: w.id, sets: [s], uses: (known?.uses ?? 0) + 1 });
    else { if (known.workoutId === w.id) known.sets.push(s); known.uses += 1; }
  }
  for (const entry of out.values()) entry.sets.sort((a, b) => a.set_no - b.set_no);
  return out;
}
