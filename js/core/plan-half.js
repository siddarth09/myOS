/**
 * Half-marathon plan (CLAUDE.md §6.1).
 *
 * Weeks are 7-day blocks ending on the race's weekday, so week 16 always ends on race day; for a
 * Sunday race they are ordinary Monday–Sunday weeks. Weeks before week 1 are base weeks (0, -1, …).
 */
import { addDays, diffDays, isValidIso, weekday } from '../util/dates.js';
import { formatDistance } from '../util/format.js';

const RACE_KM = 21.1;
const PLAN_WEEKS = 16;
const PEAK_WEEK = 13;
const PEAK_LONG_KM = 18.5;
const MAX_LONG_KM = 19;
const BASE_LONG_CAP_KM = 12;
const BASE_VOLUME_CAP_KM = 30;
/** Longest weekly step for the long run when a short plan cannot reach the full peak. */
const SAFE_STEP = 1.15;
const CUTBACK = 0.78;
const RUN_DAYS = { 2: 'easy', 4: 'quality', 6: 'long', 0: 'sunday' };
const PACE_FACTOR = { easy: 1.2, long: 1.17, tempo: 0.98, intervals: 0.93, race: 1 };
/** Share of the peak long run and weekly volume in the weeks before race week. */
const TAPER = { 14: { long: 0.73, volume: 0.75 }, 15: { long: 0.52, volume: 0.55 } };

const half = (km) => Math.round(km * 2) / 2;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const positive = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback);

/**
 * Long-run and volume targets for every week before race week.
 * @returns {Map<number, { longKm: number, volumeKm: number, cutback: boolean }>}
 */
function weeklyLoads({ firstWeek, mode, baseWeeklyKm, longRunKm, hasLongDay }) {
  const startLong = clamp(positive(longRunKm, 8), 4, 16);
  const startVolume = Math.max(positive(baseWeeklyKm, 15), startLong + 6);
  // A plan under 8 weeks has no room for a 3-week taper: it builds one week longer and never cuts back.
  const lastBuild = mode === 'finish_safely' ? 14 : PEAK_WEEK;

  const weeks = [];
  let loadsInARow = 0;
  for (let week = firstWeek; week <= lastBuild; week++) {
    if (!hasLongDay(week)) continue; // a partial first week is not a training step
    const cutback = mode !== 'finish_safely' && week % 4 === 0 && loadsInARow >= 2;
    loadsInARow = cutback ? 0 : loadsInARow + 1;
    weeks.push({ week, cutback });
  }

  const loads = new Map();
  let long = startLong;
  let volume = startVolume;
  const put = (week, cutback) => {
    const factor = cutback ? CUTBACK : 1;
    loads.set(week, { longKm: half(Math.min(long, MAX_LONG_KM) * factor), volumeKm: volume * factor, cutback });
  };

  const base = weeks.filter((w) => w.week < 1);
  base.forEach(({ week, cutback }, i) => {
    if (i > 0 && !cutback) {
      long = Math.max(long, Math.min(BASE_LONG_CAP_KM, long * 1.05));
      volume = Math.max(volume, Math.min(BASE_VOLUME_CAP_KM, volume * 1.05));
    }
    put(week, cutback);
  });

  const build = weeks.filter((w) => w.week >= 1);
  const steps = build.filter((w) => !w.cutback).length - (base.length ? 0 : 1);
  if (steps > 0) {
    const reach = mode === 'full' ? PEAK_LONG_KM : Math.min(PEAK_LONG_KM, long * SAFE_STEP ** steps);
    const peakLong = Math.max(long, reach);
    const wantedVolume = Math.max(volume * 1.15, Math.min(38, volume * 1.12 ** steps), peakLong + 10);
    const peakVolume = Math.max(volume, Math.min(wantedVolume, 65));
    const longStep = (peakLong / long) ** (1 / steps);
    const volumeStep = (peakVolume / volume) ** (1 / steps);
    build.forEach(({ week, cutback }, i) => {
      if (!cutback && (i > 0 || base.length)) {
        long *= longStep;
        volume *= volumeStep;
      }
      put(week, cutback);
    });
  } else {
    build.forEach(({ week, cutback }) => put(week, cutback));
  }

  for (let week = lastBuild + 1; week < PLAN_WEEKS; week++) {
    const taper = TAPER[week];
    loads.set(week, { longKm: half(long * taper.long), volumeKm: volume * taper.volume, cutback: false, taper: true });
  }
  return loads;
}

/** Thursday's session: distance includes warm-up and cool-down. */
function qualitySession(week, km) {
  const targetKm = Math.max(4, km);
  const hardMinutes = targetKm * 6.5 - 15; // what is left of the distance after warm-up and cool-down
  if (week % 2) {
    const minutes = clamp(Math.round(hardMinutes / 5) * 5, 10, 30);
    return {
      kind: 'tempo', targetKm,
      description: `Tempo. 10 min easy, ${minutes} min at a pace you could hold for about an hour, then easy to finish.`,
    };
  }
  const reps = clamp(Math.round(hardMinutes / 5), 3, 7);
  return {
    kind: 'intervals', targetKm,
    description: `Intervals. 10 min easy, ${reps} x 3 min hard with 2 min easy jog between, then easy to finish.`,
  };
}

/** Same session, different reminder, so a months-long plan is not one sentence repeated. */
const BASE_TEXT = [
  'Easy base run. Keep the effort low; the aim is regular running.',
  'Easy base run. If you cannot talk in full sentences, slow down or walk for a minute.',
  'Easy base run. Finish with 4 relaxed 15 s pick-ups if your legs feel good.',
  'Easy base run. Short, quick steps and relaxed shoulders.',
];
const EASY_TEXT = [
  'Easy run at a relaxed, conversational pace.',
  'Easy run. Slower than you think you need; save the effort for Thursday.',
  'Easy run on a flat route. Breathe through it, no watch-chasing.',
];
const LONG_TEXT = [
  'Long run at a pace where you can talk in full sentences.',
  'Long run. Start slower than feels natural and keep the effort even to the end.',
  'Long run, all easy. Time on your feet matters more than pace.',
];
const pick = (list, week) => list[((week % list.length) + list.length) % list.length];
/** Trek and race dates are both editable, so this has to hold whichever weeks the trek lands on. */
const AWAY_FROM_WEEK = 11;
const AWAY = 'If you are away on your trek this week, the walking replaces these runs. Do not make them up later.';

const SUNDAY_HIKE = 'If your trek plan has a hike today, do the hike instead of this.';

/** What to do on one day before race week. */
function trainingDay(day, week, load, mode) {
  const slot = RUN_DAYS[day];
  if (!slot) return { kind: 'rest', targetKm: null, description: 'Rest day. Walk or stretch if you feel like it.' };
  const baseWeek = week < 1;
  const { longKm, volumeKm, cutback, taper } = load;

  if (slot === 'long') {
    const notes = [pick(LONG_TEXT, week)];
    if (longKm >= 14) notes.push('Take water and practise your race-day fuel.');
    if (cutback) notes.push('Shorter on purpose this week so the training can sink in.');
    if (taper) notes.push('Taper: finish feeling you could do more.');
    if (week === PEAK_WEEK && mode === 'full') notes.push('This is the longest run of the plan.');
    if (mode === 'finish_safely') notes.push('Run 4 min, walk 1 min is a good way to cover it.');
    if (week >= AWAY_FROM_WEEK) notes.push(AWAY);
    return { kind: 'long', targetKm: longKm, description: notes.join(' ') };
  }
  // A light Sunday on cutback weeks: no running, so the remaining distance moves to Tuesday and Thursday.
  const rest = Math.max(0, volumeKm - longKm);
  const share = (part) => half(clamp(rest * part, 2, 14));
  if (slot === 'sunday') {
    if (cutback) {
      return { kind: 'cross', targetKm: null, description: `30–40 min of cycling, swimming or brisk walking, easy effort. ${SUNDAY_HIKE}` };
    }
    return { kind: 'easy', targetKm: share(0.28), description: `Recovery run, very easy after yesterday. ${SUNDAY_HIKE}` };
  }
  if (slot === 'quality' && !baseWeek && mode !== 'finish_safely') return qualitySession(week, share(0.36));
  const easyText = mode === 'finish_safely' ? EASY_TEXT[0] : pick(baseWeek ? BASE_TEXT : EASY_TEXT, week);
  return { kind: 'easy', targetKm: share(0.36), description: easyText };
}

/** Race week counts down to the race whatever weekday it falls on. */
function raceWeekDay(daysToRace, easyKm, mode, units) {
  if (daysToRace === 0) {
    const plan = mode === 'finish_safely'
      ? 'Start slower than feels natural and take planned walk breaks. The goal is to finish well.'
      : 'Hold back for the first 5 km, settle in, and push only in the last 5.';
    return { kind: 'race', targetKm: RACE_KM, description: `Race day: ${formatDistance(RACE_KM, units)}. ${plan}` };
  }
  if (daysToRace === 5) return { kind: 'easy', targetKm: easyKm, description: 'Short easy run to stay loose.' };
  if (daysToRace === 3) {
    return { kind: 'easy', targetKm: half(Math.max(2, easyKm * 0.75)), description: 'Short easy run with 4 x 20 s quick strides. Nothing tiring.' };
  }
  const eve = daysToRace === 1 ? 'Rest. Lay out your kit, eat what you know, go to bed early.' : 'Rest. Fitness is done; arrive fresh.';
  return { kind: 'rest', targetKm: null, description: eve };
}

/**
 * @param {{ raceDate: string, startDate: string, baseWeeklyKm?: number, longRunKm?: number, units?: 'km'|'mi', goalTimeS?: number|null }} options
 * @returns {{ sessions: { date: string, weekNo: number, kind: string, targetKm: number|null, targetPaceSPerKm: number|null, description: string }[],
 *   mode: 'full'|'compressed'|'finish_safely', weeks: number }} `weeks` is the number of whole weeks available
 */
export function generateHalfPlan({ raceDate, startDate, baseWeeklyKm, longRunKm, units = 'km', goalTimeS = null }) {
  if (!isValidIso(raceDate) || !isValidIso(startDate) || startDate > raceDate) {
    return { sessions: [], mode: 'finish_safely', weeks: 0 };
  }
  const daysOut = diffDays(startDate, raceDate);
  const weeks = Math.floor((daysOut + 1) / 7);
  const mode = weeks >= PLAN_WEEKS ? 'full' : weeks >= 8 ? 'compressed' : 'finish_safely';
  const weekOf = (iso) => PLAN_WEEKS - Math.floor(diffDays(iso, raceDate) / 7);
  const firstWeek = weekOf(startDate);

  const longDayOf = (week) => {
    const first = addDays(raceDate, -7 * (PLAN_WEEKS - week) - 6);
    return addDays(first, (6 - weekday(first) + 7) % 7);
  };
  const loads = weeklyLoads({
    firstWeek, mode, baseWeeklyKm, longRunKm, hasLongDay: (week) => longDayOf(week) >= startDate,
  });
  // A first week that starts after its long day still gets its remaining easy runs, at next week's load.
  const loadFor = (week) => loads.get(week) ?? loads.get(week + 1);
  const racePace = Number(goalTimeS) > 0 ? Number(goalTimeS) / 21.0975 : null;
  const raceWeekKm = half(clamp(positive(baseWeeklyKm, 15) * 0.25, 3, 6));

  const sessions = [];
  for (let left = daysOut; left >= 0; left--) {
    const date = addDays(raceDate, -left);
    const weekNo = weekOf(date);
    const day = weekNo === PLAN_WEEKS
      ? raceWeekDay(left, raceWeekKm, mode, units)
      : trainingDay(weekday(date), weekNo, loadFor(weekNo), mode);
    sessions.push({
      date, weekNo, kind: day.kind, targetKm: day.targetKm,
      targetPaceSPerKm: racePace && PACE_FACTOR[day.kind] ? Math.round(racePace * PACE_FACTOR[day.kind]) : null,
      description: day.description,
    });
  }
  return { sessions, mode, weeks };
}
