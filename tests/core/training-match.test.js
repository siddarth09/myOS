/** Imported activities as training: what counts, what it covers, and that nothing counts twice. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { allRuns, longEfforts, matchRuns, matchTrek, weeksOnFeet, withRecordedRuns, withRecordedTrek } from '../../js/core/training-match.js';
import { againstUsual } from '../../js/core/baseline.js';
import { sessionDone } from '../../js/ui/day-score.js';
import { findRaceRun } from '../../js/ui/training-plans.js';

const run = (id, date, km, min, over = {}) => ({ id, date, kind: 'run', distance_km: km, duration_min: min, source: 'google_health', deleted_at: null, ...over });
const act = (id, date, kind, min, over = {}) => ({ id, date, kind, duration_min: min, source: 'google_health', deleted_at: null, ...over });
const hand = (id, date, km, s, over = {}) => ({ id, date, distance_km: km, duration_s: s, kind: 'easy', deleted_at: null, ...over });
const plan = (id, date, km, over = {}) => ({ id, date, kind: 'easy', target_km: km, completed_run_id: null, deleted_at: null, ...over });
const trek = (id, date, kind, minutes) => ({ id, date, kind, target: { minutes }, completed: false, deleted_at: null });
const ids = (rows) => rows.map((r) => r.id);

test('a hand-logged run and its recording are one run', () => {
  const workouts = [run('w1', '2027-03-02', 5.2, 31), run('w2', '2027-03-02', 3, 18), run('w3', '2027-03-04', 8, 50), run('w4', '2027-03-05', 6, 36, { deleted_at: 'x' }), act('w5', '2027-03-04', 'walk', 30, { distance_km: 2 })];
  assert.deepEqual(ids(allRuns({ runs: [hand('r1', '2027-03-02', 5, 1900)], workouts })), ['w3', 'r1', 'w2'], 'newest first, one copy');
  assert.deepEqual(ids(allRuns({ runs: [hand('r1', '2027-03-02', 9, 3600)], workouts: workouts.slice(0, 1) })), ['r1', 'w1'], 'clearly different runs both count');
  assert.deepEqual(allRuns({ runs: [], workouts: [run('w', '2027-03-02', '5.2', 31)] })[0].distance_km, 5.2);
  assert.deepEqual(allRuns({ runs: [], workouts: [run('w', '2027-03-02', null, 31)] }), [], 'without a distance there is nothing to add up');
});

test('an imported run covers the planned run of its day, once', () => {
  const runs = allRuns({ runs: [], workouts: [run('a', '2027-03-02', 5.2, 31), run('b', '2027-03-04', 2, 12), run('c', '2027-03-06', 9, 60), run('d', '2027-03-06', 12.5, 80)] });
  const sessions = [plan('s1', '2027-03-02', 5), plan('s2', '2027-03-04', 8), plan('s3', '2027-03-06', 13), plan('s4', '2027-03-07', 5), plan('rest', '2027-03-02', null, { kind: 'rest' })];
  assert.deepEqual([...matchRuns(sessions, runs)].map(([s, r]) => [s, r.id]), [['s1', 'a'], ['s3', 'd']]);
  assert.deepEqual(matchRuns([plan('x', '2027-03-02', 5), plan('y', '2027-03-02', 5)], runs).size, 1, 'one run, one session');
  const linked = [hand('r', '2027-03-02', 12, 4000, { plan_session_id: 's1' }), ...runs];
  assert.equal(matchRuns(sessions, linked).has('s1'), false, 'a session with a hand-logged run is left alone');
  assert.equal(matchRuns([plan('s1', '2027-03-02', 5, { completed_run_id: 'r' })], runs).size, 0);
  const shown = withRecordedRuns(sessions, runs);
  assert.deepEqual([shown[0].completed_run_id, shown[0].recorded, sessions[0].completed_run_id], ['a', true, null]);
});

test('a race is finished by a race-length run, not by its warm-up', () => {
  const race = { race_date: '2027-11-14' };
  const session = plan('race', '2027-11-14', 21.1, { kind: 'race' });
  const runs = (km) => allRuns({ runs: [], workouts: [run('w', '2027-11-14', km, km * 6)] });
  assert.equal(findRaceRun(race, [session], runs(2)), null);
  assert.equal(findRaceRun(race, [session], runs(20.9)).id, 'w');
  assert.deepEqual([matchRuns([session], runs(14)).size, matchRuns([session], runs(21.3)).size], [0, 1]);
});

test('trek sessions are covered by the right kind of effort on their day', () => {
  const covers = (session, ...workouts) => [...matchTrek([session], workouts).values()].map((w) => w.id).join();
  const D = '2027-10-02';
  assert.equal(covers(trek('s', D, 'weighted_hike', 180), act('walk', D, 'walk', 45), act('long', D, 'walk', 120)), 'long');
  assert.equal(covers(trek('s', D, 'weighted_hike', 180), act('w', D, 'walk', 70)), '', 'under 60% of the plan');
  assert.equal(covers(trek('s', D, 'weighted_hike', 60), act('st', D, 'hike', 60, { activity: 'STAIRCLIMBER' })), '');
  assert.equal(covers(trek('s', D, 'stairs', 40), act('st', D, 'hike', 30, { activity: 'STAIRCLIMBER' })), 'st');
  assert.equal(covers(trek('s', D, 'stairs', 40), act('g', D, 'gym', 60)), '');
  assert.equal(covers(trek('s', D, 'cardio_base', 45), act('w', D, 'walk', 10), act('d', D, 'other', 40)), 'd');
  assert.equal(covers(trek('s', D, 'strength', 45), act('g', D, 'gym', 66, { source: 'hevy' })), 'g');
  assert.equal(covers(trek('s', D, 'cardio_base', 45), act('w', '2027-10-01', 'walk', 60)), '', 'another day');
  assert.equal(covers(trek('s', D, 'cardio_base', 45), act('w', D, 'walk', 60, { source: null })), '', 'only recordings; he marks his own');
  assert.equal(matchTrek([trek('a', D, 'cardio_base', 30), trek('b', D, 'weighted_hike', 60)], [act('w', D, 'walk', 90)]).size, 1, 'one effort, one session');
  const [shown] = withRecordedTrek([trek('s', D, 'stairs', 40)], [act('st', D, 'hike', 30, { activity: 'STAIRCLIMBER' })]);
  assert.deepEqual([shown.completed, shown.recorded.id], [true, 'st']);
});

test('the day score agrees with the plan pages', () => {
  const D = '2027-03-02';
  const done = (kind, session, ...workouts) => sessionDone(kind, session, { runs: [], workouts });
  assert.deepEqual([done('half', plan('s', D, 5), run('w', D, 5, 30)), done('half', plan('s', D, 10), run('w', D, 2, 12))], [true, false]);
  assert.equal(done('half', plan('s', D, 10), { ...run('w', D, null, null), source: null }), true, 'a run typed in by hand still counts');
  assert.deepEqual([done('half', plan('s', D, null, { kind: 'cross' }), act('w', D, 'walk', 6)), done('half', plan('s', D, null, { kind: 'cross' }), act('w', D, 'walk', 30))], [false, true]);
  assert.deepEqual([done('ebc', trek('s', D, 'cardio_base', 45), act('w', D, 'walk', 6)), done('ebc', trek('s', D, 'cardio_base', 45), act('w', D, 'walk', 40))], [false, true]);
});

test('weeks on feet', () => {
  const workouts = [run('r', '2027-03-02', 5, 30, { elevation_m: 20 }), act('w', '2027-03-03', 'walk', 60, { distance_km: 5 }), act('g', '2027-03-03', 'gym', 60), act('h', '2027-02-24', 'hike', 180, { distance_km: 9, elevation_m: 400 })];
  const days = [{ date: '2027-03-02', floors: 10, elevation_m: 35 }, { date: '2027-03-03', floors: 4, elevation_m: null }];
  const weeks = weeksOnFeet({ runs: [hand('copy', '2027-03-02', 5.1, 1800)], workouts, days, todayIso: '2027-03-04', weeks: 2 });
  assert.deepEqual(weeks, [
    { week: '2027-02-22', minutes: 180, km: 9, climb: 400, floors: null },
    { week: '2027-03-01', minutes: 90, km: 10.1, climb: 35, floors: 14 },
  ]);
  assert.deepEqual(ids(longEfforts(workouts, '2027-01-01')), ['w', 'h']);
});

test('against his own usual', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ date: `2027-03-0${i}`.replace('00', '01').slice(0, 10), hrv_ms: i === 9 ? 60 : 50 + (i % 2) })).slice(1);
  const at = againstUsual(rows, 'hrv_ms', { today: '2027-03-09', least: 3 });
  assert.deepEqual([at.value, at.state], [60, 'high']);
  assert.equal(againstUsual(rows.slice(-3), 'hrv_ms', { today: '2027-03-09' }).state, null, 'too few readings to say');
  assert.equal(againstUsual(rows.map((r) => ({ ...r, hrv_ms: 50 })), 'hrv_ms', { today: '2027-03-09', least: 3 }).state, 'usual');
  assert.equal(againstUsual(rows, 'hrv_ms', { today: '2027-06-01' }), null);
});
