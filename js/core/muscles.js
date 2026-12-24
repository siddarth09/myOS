/** Which muscles an exercise trains, and how much each one got in a period. Pure. */
import { addDays, diffDays, endOfMonth, startOfMonth, startOfWeek } from '../util/dates.js';

/** Order matters: the index is the muscle number stored in assets/body.bin (0 is skin). */
export const MUSCLES = [
  ['neck', 'Neck'], ['traps', 'Traps'], ['front_delts', 'Front delts'], ['side_delts', 'Side delts'], ['rear_delts', 'Rear delts'],
  ['chest', 'Chest'], ['biceps', 'Biceps'], ['triceps', 'Triceps'], ['forearms', 'Forearms'], ['abs', 'Abs'], ['obliques', 'Obliques'],
  ['lats', 'Lats'], ['upper_back', 'Upper back'], ['lower_back', 'Lower back'], ['glutes', 'Glutes'], ['quads', 'Quads'],
  ['hamstrings', 'Hamstrings'], ['adductors', 'Inner thighs'], ['abductors', 'Outer hips'], ['calves', 'Calves'],
].map(([key, label], i) => ({ key, label, index: i + 1 }));

/** Sets a week at which a muscle is drawn fully solid. Around 10 to 20 is the usual range for growth. */
export const FULL_SETS_PER_WEEK = 12;
/** A set counts whole for the muscles it is for, and half for the ones that help. */
const HELPS = 0.5;

/** First match wins, so the narrow names come before the broad ones: [pattern, trained, helping]. */
const RULES = [
  [/neck/, 'neck'],
  [/around the world/, 'front_delts side_delts', 'chest'],
  [/pallof|twist|woodchop|side bend|side plank|oblique|elbow to knee|bicycle/, 'obliques', 'abs'],
  [/crunch|sit[- ]?up|(leg|knee) raise|plank|ab wheel|rollout|v[- ]up|hollow|dead bug|toes to bar|mountain climber|flutter|\babs?\b|\bcore\b/, 'abs', 'obliques'],
  [/calf|calves/, 'calves'],
  [/adduct|copenhagen/, 'adductors'],
  [/abduct|clamshell|lateral band walk|monster walk/, 'abductors', 'glutes'],
  [/leg curl|hamstring|nordic/, 'hamstrings'],
  [/leg extension/, 'quads'],
  [/romanian|\brdl\b|stiff|good morning/, 'hamstrings glutes', 'lower_back'],
  [/deadlift|rack pull/, 'glutes hamstrings lower_back', 'quads traps upper_back forearms'],
  [/back extension|hyperextension|superman/, 'lower_back', 'glutes hamstrings'],
  [/hip thrust|glute|bridge|kickback(?!.*tricep)(?=.*(leg|glute|hip|cable))|pull through/, 'glutes', 'hamstrings'],
  [/lunge|split squat|step[- ]?up/, 'quads glutes', 'hamstrings adductors'],
  [/squat|leg press|wall sit/, 'quads glutes', 'hamstrings adductors'],
  [/kettlebell swing|\bswing/, 'glutes hamstrings', 'lower_back'],
  [/farmer|carry|suitcase/, 'forearms traps', 'abs'],
  [/shrug/, 'traps'],
  [/upright row/, 'side_delts traps', 'biceps'],
  [/face pull|rear delt|reverse fly|reverse pec/, 'rear_delts', 'upper_back'],
  [/lateral raise|side raise/, 'side_delts'],
  [/front raise/, 'front_delts'],
  [/tricep|skull|pushdown|\bjm press|close[- ]grip.*(bench|press)|(bench|press).*close[- ]grip/, 'triceps', ''],
  [/wrist|forearm|grip trainer|dead hang/, 'forearms'],
  [/reverse curl/, 'forearms', 'biceps'],
  [/hammer curl/, 'biceps', 'forearms'],
  [/curl/, 'biceps', 'forearms'],
  [/straight[- ]arm|pullover/, 'lats'],
  [/pull[- ]?up|chin[- ]?up|pull[- ]?down/, 'lats', 'biceps upper_back'],
  [/\brow\b|rowing|\brows\b/, 'upper_back lats', 'biceps rear_delts'],
  [/\bdips?\b/, 'chest triceps', 'front_delts'],
  [/incline.*(press|bench)|(press|bench).*incline/, 'chest front_delts', 'triceps'],
  [/fly|flye|crossover|pec deck/, 'chest', 'front_delts'],
  [/(shoulder|overhead|military|arnold|push|landmine|seated|standing) press|handstand/, 'front_delts', 'side_delts triceps'],
  [/bench|chest|push[- ]?up|press[- ]?up/, 'chest', 'front_delts triceps'],
  [/clean|snatch|thruster|burpee/, 'glutes quads', 'traps front_delts'],
];

const words = (s) => (s ? s.split(' ') : []);

/** @param {string} name @returns {Record<string, number>|null} share of a set per muscle; null when the name says nothing */
export function musclesFor(name) {
  const text = String(name ?? '').toLowerCase();
  const rule = RULES.find(([pattern]) => pattern.test(text));
  if (!rule) return null;
  return Object.fromEntries([...words(rule[2]).map((m) => [m, HELPS]), ...words(rule[1]).map((m) => [m, 1])]);
}

/**
 * The week or month `back` periods ago. Weeks start on Monday; the current period ends today.
 * @param {'week'|'month'} kind @param {string} today @param {number} [back]
 * @returns {{ from: string, to: string, weeks: number }} weeks: length of the whole period, so an unfinished one is not flattered
 */
export function trainingPeriod(kind, today, back = 0) {
  let from = kind === 'month' ? startOfMonth(today) : startOfWeek(today);
  for (let i = 0; i < back; i++) from = kind === 'month' ? startOfMonth(addDays(from, -1)) : addDays(from, -7);
  const end = kind === 'month' ? endOfMonth(from) : addDays(from, 6);
  return { from, to: end < today ? end : today, weeks: (diffDays(from, end) + 1) / 7 };
}

/**
 * What every muscle got between two days.
 * @param {object[]} workouts @param {object[]} sets @param {{ from: string, to: string, weeks: number }} period
 * @returns {{ muscles: Array<{ key: string, label: string, index: number, sets: number, level: number, last: string|null, exercises: Array<{ name: string, sets: number }> }>,
 *   sets: number, sessions: number, unknown: string[] }}
 *   level: 0 to 1, how solid to draw it. last: the last day it was trained, in or before the period. unknown: names no rule covers.
 */
export function muscleLoad(workouts, sets, { from, to, weeks }) {
  const dates = new Map(workouts.map((w) => [w.id, w.date]));
  const tally = new Map(MUSCLES.map((m) => [m.key, { sets: 0, last: null, exercises: new Map() }]));
  const known = new Map();
  const [sessions, unknown] = [new Set(), new Set()];
  let count = 0;
  for (const set of sets) {
    const date = dates.get(set.workout_id);
    if (!date || date > to || set.reps === 0) continue; // a failed attempt trained nothing worth drawing
    if (!known.has(set.exercise)) known.set(set.exercise, musclesFor(set.exercise));
    const share = known.get(set.exercise);
    const inside = date >= from;
    if (inside) { count += 1; sessions.add(set.workout_id); }
    if (!share) { if (inside) unknown.add(set.exercise); continue; }
    for (const [key, part] of Object.entries(share)) {
      const m = tally.get(key);
      if (part === 1 && (!m.last || date > m.last)) m.last = date;
      if (!inside) continue;
      m.sets += part;
      m.exercises.set(set.exercise, (m.exercises.get(set.exercise) ?? 0) + part);
    }
  }
  return {
    sets: count, sessions: sessions.size, unknown: [...unknown],
    muscles: MUSCLES.map((m) => {
      const t = tally.get(m.key);
      return {
        ...m, sets: t.sets, last: t.last, level: Math.min(1, t.sets / (FULL_SETS_PER_WEEK * weeks)),
        exercises: [...t.exercises].map(([name, n]) => ({ name, sets: n })).sort((a, b) => b.sets - a.sets),
      };
    }),
  };
}

/** The six regions people plan training by. */
export const REGIONS = [
  ['Legs', ['quads', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors']], ['Back', ['lats', 'upper_back', 'lower_back', 'traps']],
  ['Chest', ['chest']], ['Shoulders', ['front_delts', 'side_delts', 'rear_delts']], ['Arms', ['biceps', 'triceps', 'forearms']], ['Core', ['abs', 'obliques', 'neck']],
].map(([label, keys]) => ({ label, keys }));

/**
 * How the work was spread over the body, in whole percents that add up to 100.
 * @param {ReturnType<typeof muscleLoad>} load
 * @returns {Array<{ label: string, keys: string[], sets: number, share: number }>|null} null when nothing was trained
 */
export function distribution({ muscles }) {
  const rows = REGIONS.map((r) => ({ ...r, sets: muscles.filter((m) => r.keys.includes(m.key)).reduce((sum, m) => sum + m.sets, 0) }));
  const total = rows.reduce((sum, r) => sum + r.sets, 0);
  if (!total) return null;
  const exact = rows.map((r) => (100 * r.sets) / total);
  const share = exact.map(Math.floor);
  const spare = exact.map((v, i) => [v - share[i], i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0, left = 100 - share.reduce((a, b) => a + b, 0); i < left; i++) share[spare[i][1]] += 1;
  return rows.map((r, i) => ({ ...r, share: share[i] }));
}
