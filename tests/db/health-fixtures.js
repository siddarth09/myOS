/** Sample records in the shape of Hevy's OpenAPI file and Google's REST reference. Shared with tests/e2e/health.mjs. */

const set = (index, values) => ({ index, type: 'normal', weight_kg: null, reps: null, distance_meters: null, duration_seconds: null, rpe: null, custom_metric: null, ...values });
const exercise = (index, title, sets) => ({ index, title, notes: null, pinned_notes: [], exercise_template_id: '05293BCA', superset_id: null, sets: sets.map((s, i) => set(i, s)) });

export const hevyFixture = (over = {}) => ({
  id: 'b459cba5-cd6d-463c-abd6-54f8eafcadcb', title: 'Push day', routine_id: null, description: 'Felt strong',
  start_time: '2026-12-21T01:30:00+00:00', end_time: '2026-12-21T02:35:10+00:00', updated_at: '2026-12-21T02:40:00Z', created_at: '2026-12-21T02:36:00Z', media: [],
  exercises: [
    exercise(0, 'Bench Press (Barbell)', [{ type: 'warmup', weight_kg: 40, reps: 10 }, { weight_kg: 62.5, reps: 8, rpe: 8.5 }]),
    exercise(1, 'Pull Up', [{ reps: 12 }]),
    exercise(2, 'Plank', [{ duration_seconds: 60 }, { duration_seconds: 45 }]),
    exercise(3, 'Treadmill', [{ duration_seconds: 750, distance_meters: 2100 }]),
    exercise(4, 'Farmers Walk', [{ weight_kg: 24, distance_meters: 40 }]),
  ],
  ...over,
});

export const exercisePoint = ({ id = '2724123844716220216', ...over } = {}) => ({
  dataPointName: `users/2515055256096816351/dataTypes/exercise/dataPoints/${id}`,
  exercise: {
    interval: { startTime: '2026-12-20T23:30:00Z', startUtcOffset: '-18000s', endTime: '2026-12-21T00:05:00Z', endUtcOffset: '-18000s' },
    exerciseType: 'RUNNING', displayName: 'Running', activeDuration: '1870.5s', metricsSummary: { caloriesKcal: 340, distanceMillimeters: 5200000, steps: '5400' },
    createTime: '2026-12-21T00:10:00Z', updateTime: '2026-12-21T00:10:11.123456Z', ...over,
  },
});

export const sleepPoint = ({ id = '1', start = '2026-12-20T04:27:30Z', end = '2026-12-20T12:11:30Z', asleep = '407', metadata = { mainSleep: true, processed: true } } = {}) => ({
  dataPointName: `users/2515055256096816351/dataTypes/sleep/dataPoints/${id}`,
  sleep: {
    interval: { startTime: start, startUtcOffset: '-18000s', endTime: end, endUtcOffset: '-18000s' }, type: 'STAGES', stages: [], metadata,
    summary: { minutesInSleepPeriod: '464', minutesAsleep: asleep, minutesAwake: '57' }, updateTime: '2026-12-20T12:20:00Z',
  },
});
