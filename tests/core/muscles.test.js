import test from 'node:test';
import assert from 'node:assert/strict';
import { FULL_SETS_PER_WEEK, MUSCLES, REGIONS, distribution, muscleLoad, musclesFor, trainingPeriod } from '../../js/core/muscles.js';

const main = (name) => Object.entries(musclesFor(name) ?? {}).filter(([, v]) => v === 1).map(([k]) => k).sort().join(' ');

test('exercise names as Hevy writes them', () => {
  const cases = {
    'Squat (Barbell)': 'glutes quads', 'Hack Squat (Machine)': 'glutes quads', 'Leg Press Horizontal (Machine)': 'glutes quads',
    'Bulgarian Split Squat (Dumbbell)': 'glutes quads', 'Pendulum Squat (Machine)': 'glutes quads', 'Single Leg Extensions': 'quads',
    'Cable Crunch': 'abs', 'Decline Crunch (Weighted)': 'abs', 'Leg Raise Parallel Bars': 'abs', 'Hanging Leg Raise': 'abs',
    'Russian Twist (Weighted)': 'obliques', 'Cable Twist (Down to up)': 'obliques', 'Cable Core Pallof Press': 'obliques', 'Elbow to Knee': 'obliques',
    'Bench Press (Barbell)': 'chest', 'Chest Press (Machine)': 'chest', 'Low Cable Fly Crossovers': 'chest', 'Chest Fly (Machine)': 'chest',
    'Incline Bench Press (Smith Machine)': 'chest front_delts', 'Incline Chest Press (Machine)': 'chest front_delts', 'Bench Press - Close Grip (Barbell)': 'triceps',
    'Lateral Raise (Cable)': 'side_delts', 'Seated Lateral Raise (Dumbbell)': 'side_delts', 'Front Raise (Cable)': 'front_delts',
    'Arnold Press (Dumbbell)': 'front_delts', 'Shoulder Press (Dumbbell)': 'front_delts', 'Kettlebell Around the World': 'front_delts side_delts',
    'Face Pull': 'rear_delts', 'Rear Delt Reverse Fly (Machine)': 'rear_delts', 'Shrug (Dumbbell)': 'traps',
    'Seated Calf Raise': 'calves', 'Calf Press (Machine)': 'calves', 'Standing Calf Raise (Smith)': 'calves',
    'Seated Leg Curl (Machine)': 'hamstrings', 'Lying Leg Curl (Machine)': 'hamstrings', 'Romanian Deadlift (Barbell)': 'glutes hamstrings',
    'Deadlift (Barbell)': 'glutes hamstrings lower_back', 'Back Extension (Weighted Hyperextension)': 'lower_back', 'Hip Thrust (Machine)': 'glutes',
    'Hip Adduction (Machine)': 'adductors', 'Hip Abduction (Machine)': 'abductors', 'Lying Neck Curls (Weighted)': 'neck',
    'Bent Over Row (Barbell)': 'lats upper_back', 'Chest Supported Incline Row (Dumbbell)': 'lats upper_back', 'Iso-Lateral High Row (Machine)': 'lats upper_back',
    'Seated Cable Row - V Grip (Cable)': 'lats upper_back', 'Landmine Row': 'lats upper_back', 'Lat Pulldown (Cable)': 'lats', 'Pull Up (Weighted)': 'lats',
    'Reverse Grip Lat Pulldown (Cable)': 'lats', 'Rope Straight Arm Pulldown': 'lats', 'Farmers Walk': 'forearms traps',
    'Seated Incline Curl (Dumbbell)': 'biceps', 'Hammer Curl (Cable)': 'biceps', 'Seated Incline Hammer Curl (Dumbbell)': 'biceps', 'EZ Bar Biceps Curl': 'biceps',
    'Preacher Curl (Barbell)': 'biceps', 'Reverse Curl (Barbell)': 'forearms', 'Overhead Triceps Extension (Cable)': 'triceps', 'Triceps Rope Pushdown': 'triceps',
    'Skullcrusher (Barbell)': 'triceps', 'Single Arm Tricep Extension (Dumbbell)': 'triceps', 'Triceps Dip': 'triceps',
    Squat: 'glutes quads', 'push-ups': 'chest', 'Overhead press': 'front_delts', Dips: 'chest triceps',
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(main(name), want, name);
  assert.equal(musclesFor('Mystery machine'), null);
  assert.equal(musclesFor(null), null);
});

test('every rule names a real muscle', () => {
  const keys = new Set(MUSCLES.map((m) => m.key));
  for (const name of ['deadlift', 'squat', 'row', 'dip', 'arnold press', 'clean', 'farmer', 'pull up', 'hip abduction', 'upright row', 'swing']) {
    for (const key of Object.keys(musclesFor(name))) assert.ok(keys.has(key), `${name}: ${key}`);
  }
});

test('periods: weeks start on Monday, the current one ends today', () => {
  assert.deepEqual(trainingPeriod('week', '2026-12-24'), { from: '2026-12-21', to: '2026-12-24', weeks: 1 });
  assert.deepEqual(trainingPeriod('week', '2026-12-24', 1), { from: '2026-12-14', to: '2026-12-20', weeks: 1 });
  const month = trainingPeriod('month', '2027-01-05', 2);
  assert.deepEqual([month.from, month.to], ['2026-11-01', '2026-11-30']);
});

test('load: helpers count half, failed and later sets count nothing, last looks further back', () => {
  const workouts = [{ id: 'a', date: '2026-12-22' }, { id: 'b', date: '2026-12-10' }, { id: 'c', date: '2026-12-25' }];
  const set = (workout_id, exercise, reps = 8) => ({ workout_id, exercise, reps });
  const load = muscleLoad(workouts, [
    set('a', 'Bench Press'), set('a', 'Bench Press'), set('a', 'Bench Press', 0), set('a', 'Triceps Pushdown'), set('a', 'Odd thing'),
    set('b', 'Seated Calf Raise'), set('c', 'Bench Press'), set('gone', 'Bench Press'),
  ], trainingPeriod('week', '2026-12-24'));
  const of = (key) => load.muscles.find((m) => m.key === key);
  assert.equal(of('chest').sets, 2);
  assert.equal(of('triceps').sets, 2);
  assert.deepEqual(of('triceps').exercises, [{ name: 'Bench Press', sets: 1 }, { name: 'Triceps Pushdown', sets: 1 }]);
  assert.equal(of('chest').level, 2 / FULL_SETS_PER_WEEK);
  assert.deepEqual([of('calves').sets, of('calves').last], [0, '2026-12-10']);
  assert.deepEqual([load.sets, load.sessions, load.unknown], [4, 1, ['Odd thing']]);
});

test('a month needs a month of sets to look solid', () => {
  const workouts = [{ id: 'a', date: '2026-11-05' }];
  const sets = Array.from({ length: 24 }, () => ({ workout_id: 'a', exercise: 'Shrug', reps: 10 }));
  const level = (kind, today) => muscleLoad(workouts, sets, trainingPeriod(kind, today)).muscles[1].level;
  assert.equal(level('week', '2026-11-05'), 1);
  assert.ok(level('month', '2026-11-05') < 0.5);
});

test('distribution covers every muscle once and adds up to 100', () => {
  assert.deepEqual(REGIONS.flatMap((r) => r.keys).sort(), MUSCLES.map((m) => m.key).sort());
  const of = (names) => distribution(muscleLoad([{ id: 'a', date: '2026-12-22' }], names.map((exercise) => ({ workout_id: 'a', exercise, reps: 5 })), trainingPeriod('week', '2026-12-24')));
  assert.equal(of([]), null);
  const thirds = of(['Shrug', 'Lateral raise', 'Leg extension']);
  assert.equal(thirds.reduce((sum, r) => sum + r.share, 0), 100);
  assert.deepEqual(of(['Leg extension']).map((r) => r.share), [100, 0, 0, 0, 0, 0]);
});
