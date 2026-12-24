/** Everything Google Health offers: daily signals, details of an activity, and the one-time backfill of an account that was already connected. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ProviderError } from '../../supabase/functions/health-sync/http.js';
import { dayStamp, deterministicId } from '../../supabase/functions/health-sync/ids.js';
import { addMaxRates, googleExercise, sleepStages } from '../../supabase/functions/health-sync/map.js';
import { googleClient, syncGoogle } from '../../supabase/functions/health-sync/google.js';
import { SCOPES } from '../../supabase/functions/health-sync/oauth.js';
import { planDays, planGoogle } from '../../supabase/functions/health-sync/plan.js';
import { readSignals, signalDays, SIGNALS } from '../../supabase/functions/health-sync/signals.js';
import { exercisePoint, sleepPoint } from './health-fixtures.js';

const U = '11111111-1111-4111-8111-111111111111';
const NY = { timezone: 'America/New_York' };
const TODAY = '2026-12-24';
const EDITED = '2026-12-22T10:00:00.000Z';
const day = (iso) => { const [year, month, d] = iso.split('-').map(Number); return { year, month, day: d }; };
const rolled = (iso, key, value) => ({ civilStartTime: { date: day(iso), time: {} }, [key]: value });
const signal = (type) => SIGNALS.find((s) => s.type === type);
const walk = (n, over = {}) => exercisePoint({
  id: `walk-${n}`, exerciseType: 'WALKING', displayName: 'Walk', activeDuration: undefined, updateTime: `2026-12-${n}T17:00:00Z`,
  interval: { startTime: `2026-12-${n}T15:00:00Z`, startUtcOffset: '-18000s', endTime: `2026-12-${n}T15:50:00Z`, endUtcOffset: '-18000s' },
  metricsSummary: { distanceMillimeters: 4100000, averageHeartRateBeatsPerMinute: '104', caloriesKcal: 214.4, elevationGainMillimeters: 38000, activeZoneMinutes: '9' }, ...over,
});

/** A small database: rows by table, with the trigger rule that an older edit never wins. */
function memoryDb(tables = {}) {
  const rows = structuredClone(tables);
  const writes = [];
  const table = (name) => (rows[name] ??= []);
  return {
    userId: U, rows, writes, live: (name) => table(name).filter((r) => !r.deleted_at),
    between: async (name, from, to, ids = []) => structuredClone(table(name).filter((r) => (r.date >= from && r.date <= to) || ids.includes(r.id))),
    select: async (name) => structuredClone(table(name)),
    async upsert(name, list) {
      for (const row of list) {
        writes.push(`${name} ${row.date}`);
        const at = table(name).findIndex((r) => r.id === row.id);
        if (at < 0) table(name).push({ created_at: `${TODAY}T12:00:00.000Z`, ...row });
        else if (Date.parse(row.edited_at) >= Date.parse(table(name)[at].edited_at)) Object.assign(table(name)[at], row);
      }
      return list;
    },
    async patchUnedited(name, row, values) { const stored = table(name).find((r) => r.id === row.id && r.edited_at === row.edited_at); if (stored) { writes.push(`${name} ${row.date} patch`); Object.assign(stored, values); } },
    async removeUnedited(name, list) { for (const row of list) await this.patchUnedited(name, row, { deleted_at: EDITED }); },
  };
}

test('an activity keeps what the watch measured', () => {
  const { row, endsAt } = googleExercise(U, walk(20), NY);
  assert.deepEqual([row.kind, row.activity, row.distance_km, row.avg_hr, row.kcal, row.elevation_m, row.zone_min], ['walk', 'WALKING', 4.1, 104, 214, 38, 9]);
  assert.equal(row.max_hr, undefined, 'not read yet, so not emptied either');
  const bare = googleExercise(U, walk(20, { metricsSummary: {} }), NY).row;
  assert.deepEqual([bare.distance_km, bare.avg_hr, bare.elevation_m, bare.zone_min], [null, null, null, null]);
  const at = (time, max) => ({ startTime: `2026-12-20T${time}:00Z`, endTime: new Date(Date.parse(`2026-12-20T${time}:00Z`) + 300000).toISOString(), heartRate: { beatsPerMinuteMax: max } });
  const one = { row, endsAt };
  addMaxRates([one], null);
  assert.equal(row.max_hr, undefined);
  addMaxRates([one], [at('14:55', 160), at('15:10', 121.4), at('15:45', 131), at('15:50', 170)]);
  assert.equal(row.max_hr, 131, 'windows outside the walk do not count');
});

test('sleep stages: minutes of the main sleep, only when they were recorded', () => {
  const summary = { minutesInSleepPeriod: '464', minutesAsleep: '407', minutesAwake: '57', stagesSummary: [{ type: 'DEEP', minutes: '72' }, { type: 'REM', minutes: '95' }, { type: 'LIGHT', minutes: '240' }] };
  const night = sleepPoint();
  assert.deepEqual(sleepStages([night], NY), []);
  night.sleep.summary = summary;
  assert.deepEqual(sleepStages([night], NY), [{ date: '2026-12-20', values: { sleep_deep_min: 72, sleep_rem_min: 95, sleep_light_min: 240, sleep_awake_min: 57, sleep_in_bed_min: 464 } }]);
});

test('each daily signal, in the units of the app', () => {
  const given = {
    distance: { millimetersSum: '7421300' }, floors: { countSum: '14' }, altitude: { gainMillimetersSum: '42600' },
    'active-zone-minutes': { sumInFatBurnHeartZone: '18', sumInCardioHeartZone: '10' },
    'active-minutes': { activeMinutesRollupByActivityLevel: [{ activityLevel: 'LIGHT', activeMinutesSum: '180' }, { activityLevel: 'VIGOROUS', activeMinutesSum: '12' }] },
    'active-energy-burned': { kcalSum: 612.4 }, 'total-calories': { kcalSum: 2480.6 },
    'time-in-heart-rate-zone': { timeInHeartRateZones: [{ heartRateZone: 'LIGHT', duration: '5400s' }, { heartRateZone: 'PEAK', duration: '90s' }] },
    'run-vo2-max': { rateAvg: 44.26 }, 'daily-vo2-max': { vo2Max: 43.1 },
    'daily-heart-rate-variability': { averageHeartRateVariabilityMilliseconds: 48.23, deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds: 55 },
    'daily-oxygen-saturation': { averagePercentage: 96.4, lowerBoundPercentage: 93 }, 'daily-respiratory-rate': { breathsPerMinute: 14.8 },
    'daily-sleep-temperature-derivations': { baselineTemperatureCelsius: 34.1, nightlyTemperatureCelsius: 34.43 }, 'body-fat': { bodyFatPercentageAvg: 17.25 },
  };
  const all = SIGNALS.map((s) => signalDays(s, [s.days ? rolled('2026-12-20', s.key, given[s.type]) : { [s.key]: { date: day('2026-12-20'), ...given[s.type] } }]));
  assert.ok(all.every((d) => d.length === 1 && d[0].date === '2026-12-20'));
  assert.deepEqual(Object.assign({}, ...all.map((d) => d[0].values)), {
    distance_km: 7.421, floors: 14, elevation_m: 43, active_zone_min: 28, light_min: 180, vigorous_min: 12, active_kcal: 612, total_kcal: 2481,
    zone_light_min: 90, zone_peak_min: 2, run_vo2_max: 44.3, vo2_max: 43.1, hrv_ms: 48.2, hrv_deep_ms: 55, spo2_pct: 96.4, spo2_low_pct: 93,
    respiratory_rate: 14.8, skin_temp_delta_c: 0.33, body_fat_pct: 17.3,
  });
  assert.deepEqual(signalDays(signal('floors'), [rolled('2026-12-20', 'floors', {}), {}, { floors: { countSum: 4 } }]), [], 'empty or undated records are no day');
  assert.deepEqual(signalDays(signal('daily-oxygen-saturation'), [{ dailyOxygenSaturation: { date: day('2026-12-20'), averagePercentage: 0 } }]), []);
});

test('one refused type costs only itself, and is asked for its whole history once it works', async () => {
  const db = memoryDb();
  let broken = true;
  const asked = [];
  const read = async (type, from) => {
    asked.push(`${type} ${from}`);
    if (type === 'altitude' && broken) throw new ProviderError('forbidden', 'no');
    return type === 'floors' ? [rolled('2026-12-20', 'floors', { countSum: 9 })] : type === 'altitude' ? [rolled('2026-12-20', 'altitude', { gainMillimetersSum: 30000 })] : [];
  };
  const run = (done) => readSignals({ db, client: { rollUp: read, daily: read }, done, missing: new Set(['body']), today: TODAY, oldest: '2026-09-26', recent: '2026-12-11' });
  const first = await run({});
  assert.deepEqual(first.refused, { altitude: 'forbidden' });
  assert.equal(first.done.altitude, undefined);
  assert.ok(!asked.some((a) => a.startsWith('body-fat')), 'a scope that was not granted is not asked for');
  assert.equal(db.rows.health_days[0].floors, 9);
  broken = false;
  asked.length = 0;
  await run(first.done);
  assert.ok(asked.includes('altitude 2026-09-26') && asked.includes('floors 2026-12-11'));
  assert.deepEqual([db.rows.health_days.length, db.rows.health_days[0].floors, db.rows.health_days[0].elevation_m], [1, 9, 30]);
  assert.equal((await run(first.done)).changed, false, 'the same values again write nothing');
});

test('a day keeps the values nobody read this time, and an edited or deleted day stays', () => {
  const stored = { id: 'x', date: '2026-12-20', hrv_ms: 51, floors: 3, edited_at: dayStamp('2026-12-20'), deleted_at: null };
  const days = [{ date: '2026-12-20', values: { floors: 5 } }, { date: '2026-12-20', values: { spo2_pct: 96 } }];
  const [row] = planDays({ userId: U, days, rows: [stored] });
  assert.deepEqual([row.id, row.hrv_ms, row.floors, row.spo2_pct, row.vo2_max], [deterministicId(U, 'health_days', '2026-12-20'), 51, 5, 96, null]);
  assert.deepEqual(planDays({ userId: U, days, rows: [{ ...stored, edited_at: EDITED }] }), []);
});

test('a walk logged by hand as a hike or as "other" is the same walk', () => {
  const plan = (hand) => planGoogle({ candidates: [googleExercise(U, walk(20), NY)], rows: [{ id: 'h', date: '2026-12-20', deleted_at: null, source: null, ...hand }], runs: [], from: '2026-12-11', to: TODAY, links: {}, stamps: {}, hevyConnected: true }).workouts.length;
  assert.deepEqual([plan({ kind: 'walk' }), plan({ kind: 'hike', duration_min: 55 }), plan({ kind: 'other', duration_min: 45 })], [0, 0, 0]);
  assert.deepEqual([plan({ kind: 'hike' }), plan({ kind: 'other', duration_min: 150 }), plan({ kind: 'gym', duration_min: 50 })], [1, 1, 1]);
});

test('requests stay inside what each type accepts', async (t) => {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { seen.push({ url: String(url), body: init.body && JSON.parse(init.body) }); return new Response('{}', { headers: { 'Content-Type': 'application/json' } }); });
  const client = googleClient({ baseUrl: 'https://health.test', accessToken: 't' });
  await client.rollUp('active-minutes', '2026-09-26', TODAY, 14);
  assert.equal(seen.length, 7);
  for (const { body } of seen) assert.ok((Date.UTC(body.range.end.date.year, body.range.end.date.month - 1, body.range.end.date.day) - Date.UTC(body.range.start.date.year, body.range.start.date.month - 1, body.range.start.date.day)) / 864e5 <= 14);
  assert.deepEqual([seen[0].body.range.start.date, seen.at(-1).body.range.end.date], [day('2026-09-26'), day('2026-12-25')]);
  seen.length = 0;
  await client.daily('daily-heart-rate-variability', '2026-12-11', TODAY);
  assert.match(new URL(seen[0].url).searchParams.get('filter'), /^daily_heart_rate_variability\.date >= "2026-12-11" AND daily_heart_rate_variability\.date < "2026-12-25"$/);
});

test('an account connected before this version reads its 90 days once more, and nothing of Sid\'s is touched', async () => {
  const points = [walk('02'), walk('05'), walk('08'), walk('12'), walk('20')];
  const old = points.map((p) => googleExercise(U, p, NY)).map(({ row, stamp }) => ({
    id: row.id, user_id: U, date: row.date, kind: 'other', duration_min: row.duration_min, notes: row.notes, source: 'google_health', external_id: row.external_id,
    started_at: row.started_at, edited_at: stamp, created_at: '2026-12-23T12:00:00.000Z', deleted_at: null, activity: null, distance_km: null, avg_hr: null, max_hr: null, kcal: null, elevation_m: null, zone_min: null,
  }));
  Object.assign(old[1], { notes: 'With Mum', kind: 'hike', edited_at: '2026-12-23T18:00:00.000Z' });
  Object.assign(old[2], { deleted_at: '2026-12-23T18:00:00.000Z', edited_at: '2026-12-23T18:00:00.000Z' });
  const hand = { id: 'hand', user_id: U, date: '2026-12-20', kind: 'walk', duration_min: 50, notes: 'Mine', source: null, edited_at: EDITED, created_at: EDITED, deleted_at: null };
  old.splice(4, 1); // the walk of the 20th was matched to the hand-logged one and never stored
  const night = { id: deterministicId(U, 'sleep_logs', 'google_health', 'night:2026-12-20'), user_id: U, date: '2026-12-20', hours: 8, source: 'google_health', edited_at: EDITED, deleted_at: null };
  const db = memoryDb({ workouts: [...old, hand], sleep_logs: [night], step_logs: [], body_metrics: [], runs: [], health_days: [] });
  // Exactly the shape the first version saved.
  let cursor = {
    links: { hand: 'walk-20' }, filled: {}, queue: [], upTo: '2026-12-23', queuedOn: '2026-12-23',
    stamps: Object.fromEntries(points.map((p) => [p.dataPointName.split('/').pop(), new Date(p.exercise.updateTime).toISOString()])),
  };
  const asked = [];
  const within = (from, to, list, when) => list.filter((p) => when(p) >= from && when(p) <= to);
  const stages = sleepPoint();
  stages.sleep.summary.stagesSummary = [{ type: 'DEEP', minutes: '72' }];
  const client = {
    exercise: async (from, to) => { asked.push(`exercise ${from}`); return within(from, to, points, (p) => p.exercise.interval.startTime.slice(0, 10)); },
    heartRates: async () => [{ startTime: '2026-12-02T15:10:00Z', endTime: '2026-12-02T15:15:00Z', heartRate: { beatsPerMinuteMax: 128 } }],
    sleep: async (from, to) => within(from, to, [stages], () => '2026-12-20'), weight: async () => [], restingHeartRate: async () => [], steps: async () => [],
    rollUp: async (type, from) => { asked.push(`${type} ${from}`); return type === 'floors' ? [rolled('2026-10-01', 'floors', { countSum: 6 })] : []; },
    daily: async (type, from) => { asked.push(`${type} ${from}`); return []; },
  };
  const run = (today, deadline = Infinity) => syncGoogle({ db, client, cursor, settings: NY, scope: Object.values(SCOPES).join(' '), today, hevyConnected: true, deadline, save: async (c) => { cursor = structuredClone(c); } });
  assert.equal((await run(TODAY)).more, false);

  assert.equal(asked.filter((a) => a.startsWith('exercise')).length, 7, '90 days');
  assert.ok(asked.includes('floors 2026-09-26'));
  const rows = Object.fromEntries(db.rows.workouts.map((w) => [w.external_id ?? 'hand', w]));
  assert.equal(db.rows.workouts.length, 5, 'nothing twice, and the hand-logged walk still stands for its copy');
  assert.deepEqual([rows['walk-02'].kind, rows['walk-02'].distance_km, rows['walk-02'].max_hr, rows['walk-02'].edited_at], ['walk', 4.1, 128, '2026-12-02T17:00:00.000Z']);
  assert.deepEqual([rows['walk-05'].notes, rows['walk-05'].kind, rows['walk-05'].distance_km, rows['walk-05'].edited_at], ['With Mum', 'hike', 4.1, '2026-12-23T18:00:00.000Z'], 'his words stay, the measurements arrive');
  assert.deepEqual([Boolean(rows['walk-08'].deleted_at), rows['walk-08'].distance_km], [true, null], 'deleted stays deleted');
  assert.deepEqual([rows.hand.notes, rows.hand.distance_km], ['Mine', undefined]);
  assert.equal(db.rows.sleep_logs[0].hours, 8, 'a corrected night stays corrected');
  assert.deepEqual(db.rows.health_days.map((d) => [d.date, d.sleep_deep_min, d.floors]).sort(), [['2026-10-01', null, 6], ['2026-12-20', 72, null]]);

  asked.length = 0;
  db.writes.length = 0;
  assert.equal((await run('2026-12-25')).changed, false);
  assert.equal(asked.filter((a) => a.startsWith('exercise')).length, 1, 'only once: the next sync reads two weeks');
  assert.ok(asked.includes('floors 2026-12-12'));
  assert.deepEqual(db.writes, []);
});

test('the backfill survives being cut off by the time limit', async () => {
  const db = memoryDb();
  const asked = [];
  let cursor = { links: {}, filled: {}, stamps: {}, queue: [], upTo: TODAY, queuedOn: TODAY };
  let clock = 0;
  const empty = async () => [];
  const client = { exercise: async (from) => { asked.push(from); return []; }, sleep: empty, weight: empty, restingHeartRate: empty, steps: empty, rollUp: empty, daily: empty, heartRates: empty };
  const run = (deadline) => syncGoogle({ db, client, cursor, settings: NY, scope: Object.values(SCOPES).join(' '), today: TODAY, hevyConnected: false, deadline, save: async (c) => { cursor = structuredClone(c); }, now: () => ++clock });
  let calls = 1;
  while ((await run(clock + 2)).more) { calls++; assert.ok(calls < 12, 'it ends'); }
  assert.deepEqual([...new Set(asked)].length, 7);
  assert.equal(Object.keys(cursor.signals).length, SIGNALS.length);
});
