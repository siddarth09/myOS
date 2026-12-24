import test from 'node:test';
import assert from 'node:assert/strict';
import { generateHalfPlan } from '../../js/core/plan-half.js';
import { addDays, diffDays, isSunday, weekday } from '../../js/util/dates.js';

const RACE = '2027-11-07';
const plan = (weeksOut, extra) => generateHalfPlan({
  raceDate: RACE, startDate: addDays(RACE, 1 - 7 * weeksOut), baseWeeklyKm: 15, longRunKm: 8, units: 'km', ...extra,
});
const longs = (sessions) => sessions.filter((s) => s.kind === 'long');
const weekKm = (sessions, week) => sessions.filter((s) => s.weekNo === week && s.kind !== 'race')
  .reduce((sum, s) => sum + (s.targetKm ?? 0), 0);

/** Rules every plan must keep. */
function checkPlan({ sessions }, startDate, raceDate = RACE) {
  assert.equal(sessions.length, diffDays(startDate, raceDate) + 1, 'one session a day');
  sessions.forEach((s, i) => assert.equal(s.date, addDays(startDate, i)));
  const last = sessions.at(-1);
  assert.deepEqual([last.kind, last.date, last.weekNo, last.targetKm], ['race', raceDate, 16, 21.1]);
  assert.equal(sessions.filter((s) => s.kind === 'race').length, 1);
  for (const s of sessions) {
    assert.ok(s.description, s.date);
    if (s.kind === 'long') {
      assert.ok(s.targetKm > 0 && s.targetKm <= 19, `${s.date} ${s.targetKm}`);
      assert.ok(diffDays(s.date, raceDate) >= 7, 'no long run in race week');
    } else if (['rest', 'cross'].includes(s.kind)) assert.equal(s.targetKm, null);
    if (s.weekNo <= 0) assert.ok(!['tempo', 'intervals'].includes(s.kind), 'no intensity in base weeks');
  }
}

for (const [weeksOut, mode, firstWeek] of [
  [45, 'full', -28], [20, 'full', -3], [16, 'full', 1], [15, 'compressed', 2], [10, 'compressed', 7], [8, 'compressed', 9],
  [7, 'finish_safely', 10], [6, 'finish_safely', 11], [1, 'finish_safely', 16],
]) {
  test(`${weeksOut} weeks out is ${mode}`, () => {
    const result = plan(weeksOut);
    assert.equal(result.mode, mode);
    assert.equal(result.weeks, weeksOut);
    assert.equal(result.sessions[0].weekNo, firstWeek);
    checkPlan(result, addDays(RACE, 1 - 7 * weeksOut));
  });
}

test('full plan: shape, 18–19 km peak in week 13, cutbacks, taper', () => {
  for (const extra of [{}, { baseWeeklyKm: 5, longRunKm: 3 }, { baseWeeklyKm: 50, longRunKm: 22 }, { baseWeeklyKm: null, longRunKm: 0 }]) {
    for (const weeksOut of [16, 20, 45]) {
      const { sessions } = plan(weeksOut, extra);
      const long = (week) => longs(sessions).find((s) => s.weekNo === week).targetKm;
      assert.ok(long(13) >= 18 && long(13) <= 19);
      assert.equal(Math.max(...longs(sessions).map((s) => s.targetKm)), long(13));
      for (const week of [4, 8, 12]) assert.ok(long(week) < long(week - 1), `week ${week} cuts back`);
      assert.ok(long(14) < long(13) && long(15) < long(14));
      assert.ok(weekKm(sessions, 14) < weekKm(sessions, 13) && weekKm(sessions, 15) < weekKm(sessions, 14));
    }
  }
  const { sessions } = plan(16);
  const kindOn = (week, day) => sessions.find((s) => s.weekNo === week && weekday(s.date) === day).kind;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 0].map((d) => kindOn(5, d)), ['rest', 'easy', 'rest', 'tempo', 'rest', 'long', 'easy']);
  assert.equal(kindOn(6, 4), 'intervals');
  assert.equal(kindOn(8, 0), 'cross');
});

test('a week never exceeds the biggest week so far by much', () => {
  for (const weeksOut of [45, 20, 16, 12, 10, 8, 6]) {
    const { sessions } = plan(weeksOut);
    let best = null;
    for (let week = sessions[0].weekNo; week < 16; week++) {
      const km = weekKm(sessions, week);
      if (best !== null) assert.ok(km <= best * 1.2 + 1, `${weeksOut} out, week ${week}: ${best} → ${km}`);
      best = Math.max(best ?? 0, km);
    }
  }
});

test('compressed plans keep the 3-week taper', () => {
  for (const weeksOut of [10, 12, 8]) {
    const runs = longs(plan(weeksOut).sessions);
    const at = (week) => runs.find((s) => s.weekNo === week).targetKm;
    assert.equal(Math.max(...runs.map((s) => s.targetKm)), at(13));
    assert.ok(at(14) < at(13) && at(15) < at(14));
  }
});

test('finish safely has no intensity', () => {
  assert.ok(plan(6).sessions.every((s) => !['tempo', 'intervals'].includes(s.kind)));
});

test('a midweek start emits nothing before startDate', () => {
  for (let offset = 0; offset < 7; offset++) {
    for (const from of ['2026-12-24', '2027-07-19', '2027-09-01', '2027-10-04']) {
      const startDate = addDays(from, offset);
      checkPlan(plan(0, { startDate }), startDate);
    }
  }
});

test('races on other weekdays', () => {
  for (let offset = 1; offset < 7; offset++) {
    const raceDate = addDays(RACE, offset);
    const startDate = addDays(raceDate, -111);
    const result = generateHalfPlan({ raceDate, startDate, baseWeeklyKm: 15, longRunKm: 8 });
    assert.equal(isSunday(raceDate), false);
    checkPlan(result, startDate, raceDate);
    assert.equal(result.mode, 'full');
    const peak = longs(result.sessions).find((s) => s.weekNo === 13);
    assert.equal(peak.targetKm, 18.5);
    assert.equal(result.sessions.at(-2).kind, 'rest');
  }
});

test('race today, race past and bad dates', () => {
  assert.deepEqual(plan(0, { startDate: RACE }).sessions.map((s) => s.kind), ['race']);
  for (const extra of [{ startDate: '2027-11-08' }, { startDate: null }, { startDate: '2027-01-01', raceDate: 'soon' }]) {
    assert.deepEqual(plan(16, extra), { sessions: [], mode: 'finish_safely', weeks: 0 });
  }
});

test('paces come from the goal time, or stay null', () => {
  assert.ok(plan(16).sessions.every((s) => s.targetPaceSPerKm === null));
  assert.ok(plan(16, { goalTimeS: 0 }).sessions.every((s) => s.targetPaceSPerKm === null));
  const { sessions } = plan(16, { goalTimeS: 7200 });
  const pace = (kind) => sessions.find((s) => s.kind === kind).targetPaceSPerKm;
  assert.equal(pace('race'), 341);
  assert.equal(pace('rest'), null);
  assert.ok(pace('intervals') < pace('tempo') && pace('tempo') < pace('race') && pace('race') < pace('long') && pace('long') < pace('easy'));
});

test('trek advice never assumes trek dates, and late long runs carry it', () => {
  for (const raceDate of [RACE, '2027-05-02', '2028-11-05']) {
    const { sessions } = generateHalfPlan({ raceDate, startDate: addDays(raceDate, -111), baseWeeklyKm: 15, longRunKm: 8 });
    for (const s of sessions) {
      assert.doesNotMatch(s.description, /Everest|today, the day's walk/, s.date);
      assert.equal(/If you are away on your trek this week/.test(s.description), s.kind === 'long' && s.weekNo >= 11, s.date);
    }
  }
});

test('a long base does not repeat one sentence', () => {
  const base = plan(40).sessions.filter((s) => s.kind === 'easy' && s.weekNo <= 0 && weekday(s.date) === 2);
  base.slice(1).forEach((s, i) => assert.notEqual(s.description, base[i].description, s.date));
});
