/** Hevy and Google Health records become rows. Fixtures follow Hevy's OpenAPI file and Google's REST reference. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { deterministicId } from '../../js/util/id.js';
import { naturalId } from '../../js/db/schema.js';
import * as ids from '../../supabase/functions/health-sync/ids.js';
import { dailySteps, exerciseKind, googleBody, googleExercise, hevyBody, hevyWorkout, nights } from '../../supabase/functions/health-sync/map.js';
import { exercisePoint, hevyFixture, sleepPoint } from './health-fixtures.js';

const USER = '11111111-1111-4111-8111-111111111111';
const NY = { timezone: 'America/New_York' };

test('ids are the ones the app makes', () => {
  for (const parts of [[USER, 'workouts', 'hevy', 'a'], ['é', '"', 3]]) assert.equal(ids.deterministicId(...parts), deterministicId(...parts));
  assert.equal(ids.deterministicId(USER, 'step_logs', '2026-12-20'), naturalId(USER, 'step_logs', { date: '2026-12-20' }));
});

test('a day stamp is before any edit of that day, even at UTC+14', () => {
  assert.equal(ids.dayStamp('2026-03-01'), '2026-02-28T00:00:00.000Z');
  assert.equal(ids.editStamp('2999-01-01T00:00:00Z', Date.parse('2026-12-24T00:00:00Z')), '2026-12-24T00:00:00.000Z', 'never in the future');
});

test('a Hevy workout: evening in Boston, timed sets go to the notes', () => {
  const { row, sets, stamp } = hevyWorkout(USER, hevyFixture(), NY);
  assert.equal(row.date, '2026-12-20', '01:30 UTC on the 21st is the evening of the 20th');
  assert.deepEqual([row.kind, row.duration_min, row.source, row.external_id], ['gym', 65, 'hevy', 'b459cba5-cd6d-463c-abd6-54f8eafcadcb']);
  assert.equal(stamp, '2026-12-21T02:40:00.000Z');
  assert.equal(row.notes, 'Push day\nFelt strong\nPlank: 1:00, 0:45\nTreadmill: 2.1 km in 12:30\nFarmers Walk: 40 m');
  assert.deepEqual(sets.map((s) => [s.exercise, s.set_no, s.weight_kg, s.reps, s.rpe]), [
    ['Bench Press (Barbell)', 1, 40, 10, null], ['Bench Press (Barbell)', 2, 62.5, 8, 8.5], ['Pull Up', 3, null, 12, null], ['Farmers Walk', 4, 24, null, null],
  ]);
  assert.equal(new Set(sets.map((s) => s.id)).size, sets.length);
});

test('odd Hevy workouts', () => {
  const base = hevyFixture();
  assert.equal(hevyWorkout(USER, { ...base, end_time: base.start_time }, NY).row.duration_min, null);
  assert.equal(hevyWorkout(USER, { ...base, end_time: '2026-12-29T00:00:00Z' }, NY).row.duration_min, null, 'left running for a week');
  assert.equal(hevyWorkout(USER, { id: 'x' }, NY), null);
  assert.deepEqual(hevyWorkout(USER, { ...base, title: '', description: null, exercises: null }, NY).row.notes, null);
  assert.equal(hevyWorkout(USER, base, { timezone: 'Not/AZone' }).row.date, '2026-12-20');
});

test('Hevy measurements keep only what the app has', () => {
  assert.deepEqual(hevyBody({ date: '2026-12-20', weight_kg: 71.45, waist: 80, left_bicep_cm: 33, right_bicep_cm: null, hips: 95, fat_percent: 15 }),
    { date: '2026-12-20', values: { weight_kg: 71.45, waist_cm: 80, arm_cm: 33 } });
  assert.equal(hevyBody({ date: '2026-12-20', weight_kg: null, hips: 95 }), null);
});

test('Google exercise types', () => {
  const kinds = { STRENGTH_TRAINING: 'gym', HIIT: 'gym', RUNNING: 'run', TREADMILL: 'run', HIKING: 'hike', RUCKING: 'hike', YOGA_YIN: 'mobility', SWIMMING_POOL: 'other', SOME_NEW_TYPE: 'other', SHOWERING: null, MEDITATE: null };
  for (const [type, kind] of Object.entries(kinds)) assert.equal(exerciseKind(type, 45), kind, type);
  assert.equal(exerciseKind('WALKING', 4), null, 'crossing a car park is in the step count');
  assert.deepEqual([exerciseKind('WALKING', 5), exerciseKind('TREADMILL_WALK', 40)], ['walk', 'walk']);
});

test('a Google run: day where he was, active time, distance in the notes', () => {
  const { row, externalId, stamp } = googleExercise(USER, exercisePoint(), NY);
  assert.deepEqual([row.date, row.kind, row.duration_min, row.notes], ['2026-12-20', 'run', 31, 'Running, 5.2 km']);
  assert.equal(externalId, '2724123844716220216');
  assert.equal(stamp, '2026-12-21T00:10:11.123Z');
  assert.equal(googleExercise(USER, exercisePoint(), { ...NY, units: 'mi' }).row.notes, 'Running, 3.23 mi');
  const kathmandu = exercisePoint({ interval: { startTime: '2027-12-05T19:00:00Z', startUtcOffset: '20700s', endTime: '2027-12-05T23:00:00Z', endUtcOffset: '20700s' }, activeDuration: undefined });
  assert.deepEqual([googleExercise(USER, kathmandu, NY).row.date, googleExercise(USER, kathmandu, NY).row.duration_min], ['2027-12-06', 240]);
});

test('one night per wake date: main sleep, asleep not in bed, no naps', () => {
  const night = sleepPoint();
  const nap = sleepPoint({ start: '2026-12-20T19:00:00Z', end: '2026-12-20T20:30:00Z', asleep: '85', metadata: { nap: true, mainSleep: true } });
  const early = sleepPoint({ start: '2026-12-20T05:10:00Z', end: '2026-12-20T07:10:00Z', asleep: '118', metadata: { mainSleep: false } });
  assert.deepEqual(nights([nap, early, night], NY), [{ date: '2026-12-20', hours: 6.78 }]);
  assert.deepEqual(nights([nap], NY), [], 'a day with only a nap has no night');
});

test('hours without a summary come from stages, then from the interval', () => {
  const at = (h) => `2026-12-20T${h}:00Z`;
  const point = (sleep) => ({ sleep: { interval: { startTime: at('04:00'), endTime: at('11:00'), endUtcOffset: '-18000s' }, ...sleep } });
  assert.equal(nights([point({ stages: [{ type: 'AWAKE', startTime: at('04:00'), endTime: at('05:00') }, { type: 'LIGHT', startTime: at('05:00'), endTime: at('11:00') }] })])[0].hours, 6);
  assert.equal(nights([point({})])[0].hours, 7);
});

test('weight and resting heart rate share a day; the last weigh-in counts', () => {
  const weigh = (time, grams) => ({ weight: { sampleTime: { physicalTime: time, utcOffset: '-18000s' }, weightGrams: grams } });
  const rate = { dailyRestingHeartRate: { date: { year: 2026, month: 12, day: 20 }, beatsPerMinute: '54' } };
  assert.deepEqual(googleBody([weigh('2026-12-20T22:00:00Z', 71400), weigh('2026-12-20T12:00:00Z', 70900), weigh('2026-12-21T12:00:00Z', 0)], [rate], NY),
    [{ date: '2026-12-20', values: { weight_kg: 71.4, resting_hr: 54 } }]);
});

test('daily steps', () => {
  const day = (n, count) => ({ civilStartTime: { date: { year: 2026, month: 12, day: n }, time: {} }, steps: count && { countSum: count } });
  assert.deepEqual(dailySteps([day(1, '8430'), day(2, '0'), day(3)]), [{ date: '2026-12-01', steps: 8430 }]);
});
