import test from 'node:test';
import assert from 'node:assert/strict';
import { generateEbcPlan } from '../../js/core/plan-ebc.js';
import { generateHalfPlan } from '../../js/core/plan-half.js';
import { addDays, diffDays, rangeDays, startOfWeek, weekday } from '../../js/util/dates.js';

const TREK = '2027-10-15';
const LONG_TREK = ['weighted_hike', 'back_to_back'];
const LOADED = [...LONG_TREK, 'stairs', 'strength'];
const half = (startDate, raceDate = '2027-11-07') => generateHalfPlan({ raceDate, startDate, baseWeeklyKm: 15, longRunKm: 8 }).sessions;
const ofKind = (sessions, ...kinds) => sessions.filter((s) => kinds.includes(s.kind));

function checkPlan({ sessions }, startDate, trekStart) {
  const dates = sessions.map((s) => s.date);
  assert.deepEqual(dates, [...new Set(dates)].sort(), 'one session a day, in order');
  assert.ok(dates.every((d) => d >= startDate && d < trekStart));
  for (const s of sessions) {
    assert.ok(s.description && !/undefined|NaN/.test(s.description), s.description);
    assert.equal(typeof s.target, 'object');
    if (LONG_TREK.includes(s.kind) || s.target.pack_kg) {
      assert.ok(diffDays(s.date, trekStart) > 14, `${s.date} is inside the taper`);
    }
    if (s.target.pack_kg) assert.ok(s.target.pack_kg >= 5 && s.target.pack_kg <= 12);
  }
}

test('full plan on its own: phases in order and packs that rise from 5 kg to 12 kg', () => {
  const start = '2027-04-07';
  const plan = generateEbcPlan({ trekStart: TREK, startDate: start });
  assert.equal(plan.mode, 'full');
  assert.equal(plan.weeks, 27);
  checkPlan(plan, start, TREK);
  assert.equal(plan.sessions.length, diffDays(start, TREK));

  const week = (n) => plan.sessions.filter((s) => s.weekNo === n).map((s) => s.kind);
  assert.equal(week(2).filter((k) => k === 'cardio_base').length, 3);
  assert.equal(week(2).filter((k) => k === 'strength').length, 2);
  const first = (kind) => ofKind(plan.sessions, kind)[0].date;
  assert.ok(first('cardio_base') < first('stairs') && first('stairs') < first('weighted_hike') && first('weighted_hike') < first('back_to_back'));

  const packs = ofKind(plan.sessions, ...LONG_TREK).map((s) => s.target.pack_kg);
  assert.deepEqual([packs[0], packs.at(-1)], [5, 12]);
  assert.deepEqual(packs, [...packs].sort((a, b) => a - b));
  const pairs = ofKind(plan.sessions, 'back_to_back');
  for (const s of pairs) assert.ok([6, 0].includes(weekday(s.date)));
  for (const s of pairs.filter((p) => weekday(p.date) === 6)) {
    assert.ok(s.target.minutes >= 240 && s.target.minutes <= 360);
    assert.ok(pairs.some((p) => p.date === addDays(s.date, 1)));
  }
});

const COMBINED = [
  ['2026-12-24', TREK, '2027-11-07'], ['2027-03-02', TREK, '2027-11-07'], ['2027-06-19', TREK, '2027-11-07'], ['2027-08-08', TREK, '2027-11-07'],
  ['2027-09-15', TREK, '2027-11-07'], ['2027-05-05', '2027-11-26', '2027-11-07'], ['2027-05-05', '2027-11-20', '2027-10-30'], ['2027-05-05', TREK, '2027-08-16'],
];
for (const [start, trekStart, race] of COMBINED) {
  test(`with the half plan: start ${start}, trek ${trekStart}, race ${race}`, () => {
    const halfSessions = half(start, race);
    const plan = generateEbcPlan({ trekStart, startDate: start, halfSessions });
    checkPlan(plan, start, trekStart);
    const run = new Map(halfSessions.map((s) => [s.date, s.kind]));
    const trek = new Map(plan.sessions.map((s) => [s.date, s.kind]));
    const longRun = (d) => ['long', 'race'].includes(run.get(d));
    const longTrek = (d) => LONG_TREK.includes(trek.get(d));

    for (const d of rangeDays(start, addDays(trekStart, -1))) {
      assert.ok(!(longRun(d) && longTrek(d)), `${d} has two long sessions`);
      if (['stairs', 'strength'].includes(trek.get(d))) {
        assert.ok(!longRun(addDays(d, -1)) && !longTrek(addDays(d, -1)), `${d}: leg work the day after a long session`);
        assert.ok(!['long', 'race', 'tempo', 'intervals'].includes(run.get(d)), `${d}: leg work on a hard run day`);
      }
      const toRace = diffDays(d, race);
      if (toRace >= -7 && toRace <= 6) assert.ok(!LOADED.includes(trek.get(d)), `${d}: loaded trek work around the race`);
      assert.ok(!(trek.get(d) === 'rest' && run.has(d) && run.get(d) !== 'rest'), `${d}: "rest" on a running day`);
    }
    for (let m = startOfWeek(addDays(start, 6)); addDays(m, 6) < trekStart; m = addDays(m, 7)) {
      const free = rangeDays(m, addDays(m, 6)).filter((d) => ['rest', undefined].includes(run.get(d)) && ['rest', undefined].includes(trek.get(d)));
      assert.ok(free.length >= 1, `week of ${m} has a day free of both plans`);
    }
  });
}

test('the long run stands in for one half of a back-to-back', () => {
  const start = '2026-12-24';
  const halfSessions = half(start);
  const { sessions } = generateEbcPlan({ trekStart: TREK, startDate: start, halfSessions });
  const pairs = ofKind(sessions, 'back_to_back');
  assert.ok(pairs.length >= 2);
  for (const s of pairs) {
    assert.equal(weekday(s.date), 0);
    assert.equal(halfSessions.find((r) => r.date === addDays(s.date, -1)).kind, 'long');
    assert.match(s.description, /yesterday's long run was day 1/);
    assert.ok(s.target.minutes <= 240);
  }
  const base = sessions.filter((s) => s.date < '2027-05-31');
  assert.equal(ofKind(base, 'stairs', ...LONG_TREK).length, 0, 'a long lead time stays in base');
});

test('a long run on Sunday moves the hike to Saturday', () => {
  const halfSessions = rangeDays('2027-05-03', TREK).filter((d) => [2, 4, 0].includes(weekday(d)))
    .map((date) => ({ date, kind: weekday(date) === 0 ? 'long' : 'easy' }));
  const { sessions } = generateEbcPlan({ trekStart: TREK, startDate: '2027-05-03', halfSessions });
  const hikes = ofKind(sessions, ...LONG_TREK);
  assert.ok(hikes.length > 5);
  assert.ok(hikes.every((s) => weekday(s.date) === 6));
});

test('short lead times', () => {
  const at = (days) => generateEbcPlan({ trekStart: TREK, startDate: addDays(TREK, -days) });
  assert.equal(at(70).mode, 'compressed');
  assert.equal(at(42).mode, 'finish_safely');
  assert.ok(ofKind(at(42).sessions, ...LONG_TREK).every((s) => s.target.pack_kg <= 8 && s.target.minutes <= 240));
  assert.equal(ofKind(at(10).sessions, ...LONG_TREK, 'strength').length, 0);
  for (let days = 1; days < 120; days++) checkPlan(at(days), addDays(TREK, -days), TREK);
  for (const startDate of [TREK, '2027-12-01', null]) {
    assert.deepEqual(generateEbcPlan({ trekStart: TREK, startDate }), { sessions: [], mode: 'finish_safely', weeks: 0 });
  }
});

test('the half plan\'s cutback weeks are the trek plan\'s easier weeks', () => {
  for (const trekStart of [TREK, '2027-11-15']) {
    const halfSessions = half('2027-02-01');
    const { sessions } = generateEbcPlan({ trekStart, startDate: '2027-02-01', halfSessions });
    const cutback = new Set(halfSessions.filter((s) => s.kind === 'cross').map((s) => startOfWeek(s.date)));
    const loaded = (monday) => ofKind(sessions, ...LOADED).filter((s) => startOfWeek(s.date) === monday)
      .reduce((sum, s) => sum + s.target.minutes, 0);
    const checked = [...cutback].filter((m) => addDays(m, 28) < '2027-10-04' && loaded(m) && addDays(m, 27) < addDays(trekStart, -14));
    assert.ok(checked.length >= 6);
    for (const m of checked) assert.ok(loaded(m) < loaded(addDays(m, 7)), `week of ${m} is lighter than the next`);
  }
});

test('a trek soon after the race: light stairs before it, easy walking after it', () => {
  const { sessions } = generateEbcPlan({ trekStart: '2027-11-15', startDate: '2027-02-01', halfSessions: half('2027-02-01') });
  const from = (a, b) => sessions.filter((s) => s.date >= a && s.date <= b);
  assert.ok(from('2027-10-24', '2027-11-07').every((s) => s.kind !== 'stairs' || s.target.pack_kg === 0));
  assert.ok(from('2027-11-08', '2027-11-14').some((s) => s.kind === 'cardio_base'));
});

test('directions fit the day: route 716 has no Sunday service', () => {
  const { sessions } = generateEbcPlan({ trekStart: TREK, startDate: '2027-05-03' });
  for (const s of ofKind(sessions, ...LONG_TREK)) assert.equal(/716/.test(s.description), weekday(s.date) !== 0, s.date);
});
