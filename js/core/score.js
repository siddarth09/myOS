/** Daily and weekly score (CLAUDE.md §8). Components with nothing to measure drop out and the rest renormalise to 100. */

export const WEIGHTS = { habits: 35, training: 20, career: 20, mind: 15, nutrition: 10 };

const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);

/** Mean progress over the targets that are set, each capped so one cannot hide a miss on the other; null when none is set. */
function meanOfTargets(pairs) {
  const set = pairs.filter(([, target]) => num(target) > 0);
  if (!set.length) return null;
  return set.reduce((sum, [actual, target]) => sum + Math.min(1, num(actual) / num(target)), 0) / set.length;
}

/** Each returns 0..1, or null when the component does not apply today. */
const FRACTIONS = {
  habits: ({ scheduled, done } = {}) => (num(scheduled) > 0 ? Math.min(1, num(done) / num(scheduled)) : null),
  training: ({ active, planned, done } = {}) => (active ? Number(Boolean(done) || planned === 'rest') : null),
  career: ({ active, appsThisWeek, outreachThisWeek, weeklyAppTarget, weeklyOutreachTarget, daysElapsed } = {}) => {
    if (!active) return null;
    const share = Math.min(7, Math.max(1, num(daysElapsed))) / 7;
    return meanOfTargets([
      [appsThisWeek, num(weeklyAppTarget) * share],
      [outreachThisWeek, num(weeklyOutreachTarget) * share],
    ]);
  },
  mind: ({ active, morning, evening } = {}) => (active ? (Number(Boolean(morning)) + Number(Boolean(evening))) / 2 : null),
  nutrition: ({ active, proteinG, proteinTarget, waterMl, waterTarget } = {}) => (
    active ? meanOfTargets([[proteinG, proteinTarget], [waterMl, waterTarget]]) : null),
};

/**
 * @returns {{ score: number, breakdown: Record<string, { weight: number, fraction: number, active: boolean, points: number }>}}
 * `weight` is the nominal weight; `points` is the contribution to the renormalised score.
 */
export function dailyScore(input = {}) {
  const parts = Object.entries(WEIGHTS).map(([key, weight]) => {
    const fraction = FRACTIONS[key](input[key] ?? {});
    return { key, weight, active: fraction !== null, fraction: fraction ?? 0 };
  });
  const total = parts.reduce((sum, p) => sum + (p.active ? p.weight : 0), 0);
  let score = 0;
  const breakdown = {};
  for (const { key, weight, active, fraction } of parts) {
    const points = active ? (100 * weight * fraction) / total : 0;
    score += points;
    breakdown[key] = { weight, fraction, active, points: Math.round(points * 10) / 10 };
  }
  return { score: Math.round(score), breakdown };
}

/** Mean of the week's daily scores, plus 5 for a completed review, capped at 100. */
export function weeklyScore(dailyScores, reviewCompleted) {
  const scores = (dailyScores ?? []).filter((s) => Number.isFinite(s));
  const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  return Math.min(100, Math.round(mean + (reviewCompleted ? 5 : 0)));
}
