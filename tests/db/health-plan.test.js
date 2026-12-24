/** Health sync decisions: duplicates, Sid's own edits, deletions, paging and the OAuth return address. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dayStamp, deterministicId } from '../../supabase/functions/health-sync/ids.js';
import { googleExercise, hevyWorkout } from '../../supabase/functions/health-sync/map.js';
import { overlaps, planBody, planGoogle, planHevy, planSleep, planSteps, sameSession } from '../../supabase/functions/health-sync/plan.js';
import { stretches, syncGoogle } from '../../supabase/functions/health-sync/google.js';
import { syncHevy } from '../../supabase/functions/health-sync/hevy.js';
import { consentUrl, missingScopes, redirectUriFor, safeReturnTo, SCOPES } from '../../supabase/functions/health-sync/oauth.js';
import { exercisePoint, hevyFixture } from './health-fixtures.js';

const U = '11111111-1111-4111-8111-111111111111';
const NY = { timezone: 'America/New_York' };
const EDITED = '2026-12-22T10:00:00.000Z';
const hevy = (over) => hevyWorkout(U, hevyFixture(over), NY);
/** The same session as hevy(), as Google sees it through Health Connect. */
const copy = (over) => googleExercise(U, exercisePoint({
  id: 'copy', exerciseType: 'STRENGTH_TRAINING', displayName: 'Strength training', activeDuration: undefined, metricsSummary: {}, updateTime: '2026-12-21T02:45:00Z',
  interval: { startTime: '2026-12-21T01:32:00Z', startUtcOffset: '-18000s', endTime: '2026-12-21T02:34:00Z', endUtcOffset: '-18000s' }, ...over,
}), NY);
/** As the database returns it: imported a while after the upstream change. */
const stored = (c, over) => ({ ...c.row, created_at: '2026-12-21T03:00:00+00:00', edited_at: c.stamp, ...over });
const google = (o) => planGoogle({ candidates: [], rows: [], runs: [], from: '2026-12-11', to: '2026-12-24', links: {}, stamps: {}, hevyConnected: true, ...o });
const ids = (rows) => rows.map((r) => r.id);

test('a second sync of the same workout writes nothing; a half-written one is completed', () => {
  const c = hevy();
  const plan = (o) => planHevy({ candidates: [c], rows: [], sets: [], links: {}, ...o });
  assert.deepEqual([plan().workouts.length, plan().sets.length], [1, 4]);
  const again = plan({ rows: [stored(c)], sets: c.sets });
  assert.deepEqual([again.workouts.length, again.sets.length, again.removeSets.length], [0, 0, 0]);
  assert.equal(plan({ rows: [stored(c)], sets: c.sets.slice(0, 1) }).sets.length, 3);
});

test('Sid\'s edits and deletions win until Hevy changes the workout again', () => {
  const c = hevy();
  for (const mine of [{ notes: 'Mine', edited_at: EDITED }, { deleted_at: EDITED, edited_at: EDITED }]) {
    const old = planHevy({ candidates: [c], rows: [stored(c, mine)], sets: [], links: {} });
    assert.deepEqual([old.workouts.length, old.sets.length], [0, 0]);
    const own = { id: 'own-set', workout_id: c.id, deleted_at: null };
    const next = hevy({ updated_at: '2026-12-23T08:00:00Z' });
    const plan = planHevy({ candidates: [next], rows: [stored(c, mine)], sets: [...c.sets, own], links: {} });
    assert.deepEqual([plan.workouts[0].deleted_at, plan.sets.length, plan.removeSets], [null, 4, ['own-set']]);
  }
});

test('overlap needs a shared stretch, not a shared minute', () => {
  const at = (start, minutes) => ({ started_at: `2026-12-20T${start}:00Z`, duration_min: minutes });
  assert.ok(overlaps(at('10:00', 60), at('10:50', 60)));
  assert.ok(overlaps(at('10:00', 60), at('10:20', 5)));
  assert.ok(!overlaps(at('10:00', 60), at('10:58', 30)), 'a run straight after the gym');
  assert.ok(!overlaps(at('10:00', 60), at('12:00', 60)));
  assert.ok(!overlaps({ duration_min: 60 }, at('10:00', 60)));
});

test('one workout from Hevy and Google, whichever comes first', () => {
  const [h, g] = [hevy(), copy()];
  assert.deepEqual(google({ candidates: [g], rows: [stored(h)] }).workouts, [], 'Hevy first');
  const later = planHevy({ candidates: [h], rows: [stored(g)], sets: [], links: {} });
  assert.deepEqual([ids(later.workouts), ids(later.remove)], [[h.id], [g.id]], 'Google first');
  // Google revised its copy after the import, so only the remembered stamp shows that Sid did not touch it.
  const revised = stored(g, { edited_at: '2026-12-21T09:00:00.000Z' });
  assert.equal(planHevy({ candidates: [h], rows: [revised], sets: [], links: {}, googleStamps: { copy: '2026-12-21T09:00:00.000Z' } }).remove.length, 1);
  assert.equal(planHevy({ candidates: [h], rows: [revised], sets: [], links: {} }).remove.length, 0, 'an edited copy is not taken away');
});

test('a Hevy workout deleted in the app does not return as its Google copy', () => {
  const rows = [stored(hevy(), { deleted_at: EDITED, edited_at: EDITED })];
  assert.equal(google({ candidates: [copy()], rows }).workouts.length, 0);
  assert.equal(google({ candidates: [copy()], rows, hevyConnected: false }).workouts.length, 1, 'Hevy was disconnected and its data removed');
});

test('a hand-logged entry stands for one matching workout, and the choice is remembered', () => {
  const gym = { id: 'hand', date: '2026-12-20', kind: 'gym', duration_min: 60, source: null, deleted_at: null };
  assert.ok(sameSession(hevy().row, gym));
  assert.ok(sameSession(hevy().row, { ...gym, duration_min: null }));
  assert.ok(!sameSession(hevy().row, { ...gym, duration_min: 20 }));
  assert.ok(!sameSession(hevy().row, { ...gym, kind: 'run' }));
  assert.ok(!sameSession({ ...gym, kind: 'other' }, { ...gym, kind: 'other', duration_min: null }));
  const first = planHevy({ candidates: [hevy()], rows: [gym], sets: [], links: {} });
  assert.deepEqual([first.workouts.length, first.links], [0, { hand: hevy().externalId }]);
  const second = hevy({ id: 'second', start_time: '2026-12-20T15:00:00Z', end_time: '2026-12-20T16:00:00Z' });
  const next = planHevy({ candidates: [hevy(), second], rows: [gym], sets: [], links: first.links });
  assert.deepEqual(ids(next.workouts), [second.id]);
  assert.equal(planHevy({ candidates: [hevy()], rows: [], sets: [], links: first.links }).workouts.length, 0, 'deleting the entry does not bring the copy in');
});

test('a Google run already in the half marathon log is not added', () => {
  const c = googleExercise(U, exercisePoint(), NY);
  const run = { id: 'run', date: '2026-12-20', duration_s: 1900, deleted_at: null };
  assert.equal(google({ candidates: [c], runs: [run] }).workouts.length, 0);
  assert.equal(google({ candidates: [c], runs: [{ ...run, deleted_at: EDITED }] }).workouts.length, 1);
});

test('gone from Google: removed when untouched, kept when edited', () => {
  const c = googleExercise(U, exercisePoint(), NY);
  assert.deepEqual(ids(google({ rows: [stored(c)] }).remove), [c.id]);
  assert.equal(google({ rows: [stored(c, { edited_at: EDITED })] }).remove.length, 0);
  assert.equal(google({ rows: [stored(c)], from: '2026-12-21' }).remove.length, 0, 'outside the days that were read');
  // And back again if Google returns it.
  assert.equal(google({ candidates: [c], rows: [stored(c, { deleted_at: EDITED })] }).workouts.length, 1);
});

test('sleep: one night a day, his own first', () => {
  const night = { date: '2026-12-20', hours: 6.78 };
  const plan = (rows, nights = [night]) => planSleep({ userId: U, nights, rows, from: '2026-12-11', to: '2026-12-24' });
  const [row] = plan([]).upsert;
  assert.equal(row.edited_at, dayStamp('2026-12-20'));
  assert.equal(plan([row]).upsert.length, 0);
  assert.equal(plan([{ ...row, hours: 6.5 }]).upsert.length, 1, 'Google finished processing the night');
  assert.equal(plan([{ ...row, hours: 6.5, edited_at: EDITED }]).upsert.length, 0);
  assert.equal(plan([{ ...row, deleted_at: EDITED, edited_at: EDITED }]).upsert.length, 0);
  const hand = { id: 'hand', date: '2026-12-20', hours: 7, source: null, deleted_at: null };
  assert.deepEqual([plan([hand]).upsert.length, plan([hand, row]).upsert.length, ids(plan([hand, row]).remove)], [0, 0, [row.id]]);
  assert.deepEqual(ids(plan([row], []).remove), [row.id]);
});

test('steps grow through the day; a corrected day stays corrected', () => {
  const days = [{ date: '2026-12-20', steps: 900 }];
  const [row] = planSteps({ userId: U, days, rows: [] });
  assert.equal(row.id, deterministicId(U, 'step_logs', '2026-12-20'));
  assert.equal(planSteps({ userId: U, days, rows: [row] }).length, 0);
  assert.equal(planSteps({ userId: U, days, rows: [{ ...row, steps: 400 }] }).length, 1);
  assert.equal(planSteps({ userId: U, days, rows: [{ ...row, steps: 400, edited_at: EDITED }] }).length, 0);
});

test('body: one row a day across Hevy, Google and his own entries', () => {
  const day = (values) => [{ date: '2026-12-20', values }];
  const plan = (provider, values, rows, filled = {}) => planBody({ userId: U, provider, days: day(values), rows, filled });
  const [row] = plan('google_health', { weight_kg: 71.4, resting_hr: 54 }, []).upsert;
  assert.equal(plan('google_health', { weight_kg: 71.4, resting_hr: 54 }, [row]).upsert.length, 0);
  assert.equal(plan('google_health', { weight_kg: 71 }, [row]).upsert[0].weight_kg, 71);
  const fill = plan('hevy', { weight_kg: 70, waist_cm: 80 }, [row]);
  assert.deepEqual([fill.upsert.length, fill.patch[0].values], [0, { waist_cm: 80 }]);
  assert.equal(plan('hevy', { waist_cm: 80 }, [{ ...row, deleted_at: EDITED, edited_at: EDITED }]).upsert.length, 0, 'he deleted that day');

  const hand = { id: 'hand', date: '2026-12-20', weight_kg: 72, resting_hr: null, source: null, deleted_at: null };
  const added = plan('google_health', { weight_kg: 71.4, resting_hr: 54 }, [hand]);
  assert.deepEqual([added.patch[0].values, added.filled], [{ resting_hr: 54 }, { '2026-12-20': ['resting_hr'] }]);
  assert.equal(plan('google_health', { resting_hr: 54 }, [hand], added.filled).patch.length, 0, 'a value he cleared stays cleared');
});

test('what Google is asked for: 90 days once, then two weeks, more after a break', () => {
  const all = stretches(null, '2026-12-24');
  assert.deepEqual([all[0], all.length, all.at(-1)[0]], [['2026-12-11', '2026-12-24'], 7, '2026-09-26']);
  for (const [i, [from, to]] of all.entries()) assert.ok(from <= to && (i === 0 || all[i - 1][0] > to), 'no gap and no overlap');
  assert.deepEqual(stretches('2026-12-23', '2026-12-24'), [['2026-12-11', '2026-12-24']]);
  assert.deepEqual(stretches('2026-12-01', '2026-12-24'), [['2026-12-11', '2026-12-24'], ['2026-11-29', '2026-12-10']]);
  assert.equal(stretches('2026-01-01', '2026-12-24').at(-1)[0], '2026-09-26');
});

/** A database that starts empty and keeps what is written. */
function fakeDb() {
  const written = {};
  return { userId: U, written, between: async () => [], select: async () => [], patch: async () => [], removeUnedited: async () => {}, patchUnedited: async () => [],
    upsert: async (table, rows) => { (written[table] ??= []).push(...rows); return rows; } };
}

test('Hevy import: stops at the deadline, resumes at the next page, then reads only changes', async () => {
  const db = fakeDb();
  const calls = [];
  const workout = (n) => hevyFixture({ id: `w${n}`, start_time: `2026-11-${String(n).padStart(2, '0')}T15:00:00Z`, end_time: `2026-11-${String(n).padStart(2, '0')}T16:00:00Z` });
  const client = {
    workouts: async (n) => { calls.push(`workouts ${n}`); return { page: n, page_count: 3, workouts: [workout(n)] }; },
    events: async (n, since) => { calls.push(`events ${n} ${since}`); return { page: n, page_count: 1, events: [] }; },
    measurements: async (n) => { calls.push(`body ${n}`); return { page: n, page_count: 2, body_measurements: [{ date: `2026-11-0${n}`, weight_kg: 70 }] }; },
  };
  let cursor = {};
  let clock = Date.parse('2026-12-24T12:00:00Z');
  const run = (deadline) => syncHevy({ db, client, cursor, settings: NY, googleStamps: {}, deadline, save: async (c) => { cursor = c; }, now: () => { clock += 1000; return clock; } });
  assert.equal((await run(clock + 3000)).more, true);
  assert.deepEqual(calls, ['workouts 1', 'workouts 2']);
  assert.equal((await run(Infinity)).more, false);
  assert.deepEqual(calls.slice(2), ['workouts 3', 'body 1', 'body 2']);
  assert.equal(db.written.workouts.length, 3);
  assert.equal(cursor.since, '2026-12-24T11:50:01.000Z', 'from ten minutes before the import began');
  await run(Infinity);
  assert.equal(calls[5], 'events 1 2026-12-24T11:50:01.000Z');
});

test('Google import: each stretch is saved, ungranted data is not asked for', async () => {
  const db = fakeDb();
  const asked = [];
  const client = Object.fromEntries(['exercise', 'sleep', 'weight', 'restingHeartRate', 'steps'].map((name) => [name, async (from) => { asked.push(`${name} ${from}`); return []; }]));
  for (const name of ['rollUp', 'daily']) client[name] = async (type) => { asked.push(type); return []; };
  let cursor = {};
  let clock = 0;
  const run = (deadline) => syncGoogle({ db, client, cursor, settings: NY, scope: `${SCOPES.activity} ${SCOPES.body}`, today: '2026-12-24', hevyConnected: false, deadline, save: async (c) => { cursor = c; }, now: () => ++clock });
  assert.equal((await run(2)).more, true);
  assert.equal(cursor.queue.length, 5);
  assert.equal(cursor.upTo, null);
  assert.equal((await run(Infinity)).more, false);
  assert.deepEqual([cursor.queue.length, cursor.upTo], [0, '2026-12-24']);
  assert.equal(asked.filter((a) => a.startsWith('exercise')).length, 7);
  assert.ok(!asked.some((a) => a.startsWith('sleep')));
});

test('the callback returns only to the app', () => {
  for (const ok of ['https://siddarth09.github.io/myOS/', 'http://localhost:5173/', 'http://127.0.0.1:39211/', 'http://127.0.0.1:5173/index.html']) assert.equal(safeReturnTo(ok), ok);
  assert.equal(safeReturnTo('https://siddarth09.github.io/myOS/?next=//evil.test#x'), 'https://siddarth09.github.io/myOS/');
  for (const bad of [
    'https://evil.test/', 'https://siddarth09.github.io.evil.test/myOS/', 'https://siddarth09.github.io@evil.test/myOS/', 'https://siddarth09.github.io/other/', 'https://siddarth09.github.io/myOS/../other/',
    'http://siddarth09.github.io/myOS/', 'http://localhost:9999/', 'https://127.0.0.1:1/', 'http://127.0.0.1.evil.test:80/', 'javascript:alert(1)', '//evil.test', '', null, {},
  ]) assert.equal(safeReturnTo(bad), null, String(bad));
  assert.equal(safeReturnTo('https://os.example/', 'https://os.example'), 'https://os.example/');
});

test('the consent request asks for a lasting token, with PKCE', () => {
  const url = new URL(consentUrl({ authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', clientId: 'a.apps.googleusercontent.com', redirectUri: 'https://p.supabase.co/functions/v1/health-sync/callback', state: 's', challenge: 'c' }));
  const get = (k) => url.searchParams.get(k);
  assert.deepEqual([get('access_type'), get('prompt'), get('code_challenge_method'), get('response_type')], ['offline', 'consent', 'S256', 'code']);
  assert.equal(get('scope').split(' ').length, 3);
  assert.deepEqual(missingScopes(`${SCOPES.sleep} openid`), ['activity', 'body']);
  assert.equal(redirectUriFor('https://p.supabase.co'), 'https://p.supabase.co/functions/v1/health-sync/callback');
  assert.equal(redirectUriFor('http://kong:8000'), 'http://127.0.0.1:54321/functions/v1/health-sync/callback');
});
