/** Reads Google Health and writes workouts, sleep, weight, resting heart rate, steps and, through signals.js, the daily signals. */
import { ProviderError, request } from './http.js';
import { addMaxRates, dailySteps, googleBody, googleExercise, nights, RATE_WINDOW_S, sleepStages } from './map.js';
import { planBody, planGoogle, planSleep, planSteps } from './plan.js';
import { addDays } from './ids.js';
import { missingScopes } from './oauth.js';
import { applyBody } from './hevy.js';
import { readSignals, writeDays } from './signals.js';

export const HISTORY_DAYS = 90;
/** Watches and Health Connect deliver late and Google revises recent nights, so each sync reads this much again. */
export const RECENT_DAYS = 14;
const MAX_PAGES = 40;

const AGAIN = 'Google ended the connection. Connect again. If this happens every week, publish the consent screen (step 5 of the setup).';

/** @returns {Promise<any>} the token answer */
export async function googleToken(tokenUrl, params) {
  const res = await request('Google', tokenUrl, { method: 'POST', body: new URLSearchParams(params) });
  if (res.ok && res.body?.access_token) return res.body;
  const code = res.body?.error;
  console.error('google token refused', res.status, typeof code === 'string' ? code.slice(0, 40) : '');
  if (code === 'invalid_grant') throw new ProviderError('invalid_grant', AGAIN, { needsAction: true });
  if (code === 'invalid_client' || code === 'unauthorized_client') {
    throw new ProviderError('client_rejected', 'Google did not accept the client ID and secret. Copy both again from Google Cloud and connect again.', { needsAction: true });
  }
  throw new ProviderError('unexpected', 'Google did not give access. Connect again.', { needsAction: true });
}

/** The words for a refused data request. */
function refusal({ status, body }) {
  const error = body?.error ?? {};
  const reasons = (error.details ?? []).flatMap((d) => [d.reason, d.metadata?.detailedReasons]).filter(Boolean).join(' ');
  if (/ACCOUNT_NOT_LINKED/.test(reasons)) {
    return new ProviderError('not_linked', 'Your Google account has no Google Health profile yet. Open the Google Health app, sign in with that account, then sync again.', { needsAction: true });
  }
  if (/SERVICE_DISABLED|accessNotConfigured/.test(`${reasons} ${JSON.stringify(error.errors ?? '')}`)) {
    return new ProviderError('api_disabled', 'The Google Health API is off in your Cloud project. Enable it (step 2 of the setup), wait a few minutes, then sync again.', { needsAction: true });
  }
  if (status === 401) return new ProviderError('invalid_grant', AGAIN, { needsAction: true });
  if (status === 403) return new ProviderError('forbidden', 'Google refused access to your health data. Connect again and leave every permission ticked.', { needsAction: true });
  return new ProviderError('unexpected', `Google Health answered with an error (${status}). The next sync tries again.`);
}

const civil = (date) => { const [year, month, day] = date.split('-').map(Number); return { date: { year, month, day } }; };

/** @param {{ baseUrl: string, accessToken: string }} o */
export function googleClient({ baseUrl, accessToken }) {
  const call = async (path, init = {}) => {
    const res = await request('Google Health', `${baseUrl}/v4/users/me/dataTypes/${path}`, { ...init, headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', ...init.headers } });
    if (!res.ok) throw refusal(res);
    return res.body ?? {};
  };
  /** Every page, or an error: a partial answer would make the rest look deleted. */
  const pages = async (key, load) => {
    const out = [];
    let token = '';
    for (let i = 0; i < MAX_PAGES; i++) {
      const body = await load(token);
      out.push(...(body[key] ?? []));
      token = body.nextPageToken;
      if (!token) return out;
    }
    throw new ProviderError('unexpected', 'Google Health sent more data than expected. The next sync tries again.');
  };
  /** The stream with overlapping devices merged. field: what the date filter applies to. Days are inclusive. */
  const reconciled = (type, field, from, to, pageSize) => pages('dataPoints', (pageToken) => call(`${type}/dataPoints:reconcile?${new URLSearchParams({
    filter: `${field} >= "${from}" AND ${field} < "${addDays(to, 1)}"`, pageSize: String(pageSize), ...(pageToken && { pageToken }),
  })}`));
  const post = (path, body) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const rollUp = async (type, from, to, days) => {
    const out = [];
    for (let start = from; start <= to; start = addDays(start, days)) {
      const end = [addDays(start, days - 1), to].sort()[0];
      out.push(...await pages('rollupDataPoints', (pageToken) => post(`${type}/dataPoints:dailyRollUp`, {
        range: { start: civil(start), end: civil(addDays(end, 1)) }, windowSizeDays: 1, ...(pageToken && { pageToken }),
      })));
    }
    return out;
  };
  return {
    exercise: (from, to) => reconciled('exercise', 'exercise.interval.civil_start_time', from, to, 25),
    sleep: (from, to) => reconciled('sleep', 'sleep.interval.civil_end_time', from, to, 25),
    weight: (from, to) => reconciled('weight', 'weight.sample_time.civil_time', from, to, 1000),
    restingHeartRate: (from, to) => reconciled('daily-resting-heart-rate', 'daily_resting_heart_rate.date', from, to, 1000),
    /** Daily totals with overlapping devices merged, asked for in ranges Google accepts. */
    rollUp,
    steps: (from, to) => rollUp('steps', from, to, 90),
    /** A type with one record per day. */
    daily: (type, from, to) => reconciled(type, `${type.replaceAll('-', '_')}.date`, from, to, 1000),
    /** Lowest, average and highest heart rate in five-minute windows between two instants, at most 14 days apart. */
    heartRates: (start, end) => pages('rollupDataPoints', (pageToken) => post('heart-rate/dataPoints:rollUp', {
      range: { startTime: new Date(start).toISOString(), endTime: new Date(Math.min(end, start + 14 * 86400000)).toISOString() },
      windowSize: `${RATE_WINDOW_S}s`, pageSize: 5000, ...(pageToken && { pageToken }),
    })),
  };
}

/**
 * The stretches still to read, newest first: [from, to] pairs of at most RECENT_DAYS days. Without a finished
 * sync that is the last 90 days; afterwards the recent days, or further back after a long break.
 * @param {string|null} upTo the last day a finished sync covered
 */
export function stretches(upTo, today) {
  const oldest = addDays(today, 1 - HISTORY_DAYS);
  const recent = addDays(today, 1 - RECENT_DAYS);
  const back = upTo ? [addDays(upTo, -2), recent].sort()[0] : oldest;
  const from = back > oldest ? back : oldest;
  const out = [];
  for (let to = today; to >= from; to = addDays(to, -RECENT_DAYS)) out.push([[addDays(to, 1 - RECENT_DAYS), from].sort().at(-1), to]);
  return out;
}

/**
 * Raised when an import learns to read more. A cursor from before starts over at 90 days, once; ids and edit
 * times keep that from repeating or overwriting anything.
 */
const VERSION = 2;
/** These concern the whole connection. Anything else a type answers with concerns that type alone. */
const STOPS_ALL = new Set(['invalid_grant', 'api_disabled', 'not_linked', 'busy', 'unavailable']);

/**
 * @param {{ db: object, client: ReturnType<typeof googleClient>, cursor: object, settings: object, scope: string, today: string,
 *   hevyConnected: boolean, deadline: number, save: (cursor: object) => Promise<void>, now?: () => number }} o
 * @returns {Promise<{ more: boolean, changed: boolean }>}
 */
export async function syncGoogle({ db, client, cursor, settings, scope, today, hevyConnected, deadline, save, now = Date.now }) {
  let state = { links: {}, filled: {}, stamps: {}, signals: {}, skipped: [], ...cursor };
  if (state.v !== VERSION) state = { ...state, v: VERSION, queue: [], upTo: null, skipped: [] };
  const fresh = !state.queue?.length;
  if (fresh) state.queue = stretches(state.upTo, today);
  else if (state.queuedOn !== today) state.queue = [stretches(today, today)[0], ...state.queue]; // left over from an earlier day
  state.queuedOn = today;
  const missing = new Set(missingScopes(scope));
  const context = { db, client, settings, hevyConnected, missing };
  let changed = false;
  let retry = fresh && state.upTo ? state.skipped : []; // parts refused last time that may work again
  while (state.queue.length) {
    if (now() > deadline) return { more: true, changed };
    const [from, to] = state.queue[0];
    const done = await readStretch({ ...context, state, from, to });
    changed ||= done.changed;
    state = { ...state, ...done.state, queue: state.queue.slice(1) };
    const back = retry.filter((part) => done.worked.includes(part));
    retry = [];
    if (back.length) { // read what it missed while it was refused
      state.queue = stretches(null, today).slice(1);
      state.skipped = state.skipped.filter((part) => !back.includes(part));
    }
    if (!state.queue.length) state.upTo = today;
    await save(state);
  }
  if (now() > deadline) return { more: true, changed };
  const signals = await readSignals({ db, client, done: state.signals, missing, today, oldest: addDays(today, 1 - HISTORY_DAYS), recent: addDays(today, 1 - RECENT_DAYS) });
  await save({ ...state, signals: signals.done });
  return { more: false, changed: changed || signals.changed };
}

/** Two weeks of everything that has a row of its own. One refused type does not hold up the others. */
async function readStretch({ db, client, settings, hevyConnected, missing, state, from, to }) {
  const next = {};
  const worked = [];
  const skipped = new Set(state.skipped);
  let refused = null;
  let changed = false;
  const part = async (name, work) => {
    try {
      const result = await work();
      worked.push(name);
      return result;
    } catch (err) {
      if (!(err instanceof ProviderError) || STOPS_ALL.has(err.code)) throw err;
      console.warn('google type refused', name, err.code);
      skipped.add(name);
      refused ??= err;
      return null;
    }
  };
  if (!missing.has('activity')) {
    const workouts = await part('exercise', () => readWorkouts({ db, client, settings, state, from, to, hevyConnected, rates: !missing.has('body') }));
    if (workouts) {
      changed ||= workouts.changed;
      Object.assign(next, { links: workouts.links, stamps: recentStamps({ ...state.stamps, ...workouts.stamps }, state.queuedOn) });
    }
    changed = await part('steps', () => readSteps({ db, client, from, to })) || changed;
  }
  if (!missing.has('sleep')) changed = await part('sleep', () => readSleep({ db, client, settings, from, to })) || changed;
  if (!missing.has('body')) {
    const [weights, rates, rows] = await Promise.all([
      part('weight', () => client.weight(from, to)), part('resting heart rate', () => client.restingHeartRate(from, to)), db.between('body_metrics', from, to)]);
    const plan = planBody({ userId: db.userId, provider: 'google_health', days: googleBody(weights ?? [], rates ?? [], settings), rows, filled: state.filled });
    changed = await applyBody(db, plan) || changed;
    next.filled = plan.filled;
  }
  if (refused && !worked.length) throw refused;
  return { state: { ...next, skipped: [...skipped] }, worked, changed };
}

/** Only workouts a sync may still read again need their upstream time remembered. */
const recentStamps = (stamps, today) => Object.fromEntries(Object.entries(stamps).filter(([, at]) => at >= addDays(today, -HISTORY_DAYS - RECENT_DAYS)));

async function readWorkouts({ db, client, settings, state, from, to, hevyConnected, rates }) {
  const candidates = (await client.exercise(from, to)).map((p) => googleExercise(db.userId, p, settings)).filter(Boolean);
  const [rows, runs] = await Promise.all([
    db.between('workouts', addDays(from, -1), addDays(to, 1), candidates.map((c) => c.id)), db.between('runs', from, to),
  ]);
  if (rates && candidates.length) {
    const [start, end] = [Math.min(...candidates.map((c) => Date.parse(c.row.started_at))), Math.max(...candidates.map((c) => c.endsAt))];
    // Worth having, not worth stopping for.
    addMaxRates(candidates, await client.heartRates(start, end).catch((err) => { console.warn('google heart rates skipped', err.code ?? err.name); return null; }));
  }
  const plan = planGoogle({ candidates, rows, runs, from, to, links: state.links, stamps: state.stamps, hevyConnected });
  await db.upsert('workouts', plan.workouts);
  for (const { row, values } of plan.fill) await db.patchUnedited('workouts', row, values);
  await db.removeUnedited('workouts', plan.remove);
  return { ...plan, changed: plan.workouts.length + plan.fill.length + plan.remove.length > 0 };
}

async function readSteps({ db, client, from, to }) {
  const [points, rows] = await Promise.all([client.steps(from, to), db.between('step_logs', from, to)]);
  const plan = planSteps({ userId: db.userId, days: dailySteps(points), rows });
  await db.upsert('step_logs', plan);
  return plan.length > 0;
}

async function readSleep({ db, client, settings, from, to }) {
  const [points, rows] = await Promise.all([client.sleep(from, to), db.between('sleep_logs', from, to)]);
  const plan = planSleep({ userId: db.userId, nights: nights(points, settings), rows, from, to });
  await db.upsert('sleep_logs', plan.upsert);
  await db.removeUnedited('sleep_logs', plan.remove);
  const stages = await writeDays(db, sleepStages(points, settings).filter((d) => d.date >= from && d.date <= to));
  return stages || plan.upsert.length + plan.remove.length > 0;
}
