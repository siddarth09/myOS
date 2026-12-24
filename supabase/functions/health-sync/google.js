/** Reads Google Health and writes workouts, sleep, weight, resting heart rate and steps. */
import { ProviderError, request } from './http.js';
import { dailySteps, googleBody, googleExercise, nights } from './map.js';
import { planBody, planGoogle, planSleep, planSteps } from './plan.js';
import { addDays } from './ids.js';
import { missingScopes } from './oauth.js';
import { applyBody } from './hevy.js';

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
  return {
    exercise: (from, to) => reconciled('exercise', 'exercise.interval.civil_start_time', from, to, 25),
    sleep: (from, to) => reconciled('sleep', 'sleep.interval.civil_end_time', from, to, 25),
    weight: (from, to) => reconciled('weight', 'weight.sample_time.civil_time', from, to, 1000),
    restingHeartRate: (from, to) => reconciled('daily-resting-heart-rate', 'daily_resting_heart_rate.date', from, to, 1000),
    steps: (from, to) => pages('rollupDataPoints', (pageToken) => call('steps/dataPoints:dailyRollUp', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ range: { start: civil(from), end: civil(addDays(to, 1)) }, windowSizeDays: 1, ...(pageToken && { pageToken }) }),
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
 * @param {{ db: object, client: ReturnType<typeof googleClient>, cursor: object, settings: object, scope: string, today: string,
 *   hevyConnected: boolean, deadline: number, save: (cursor: object) => Promise<void>, now?: () => number }} o
 * @returns {Promise<{ more: boolean, changed: boolean }>}
 */
export async function syncGoogle({ db, client, cursor, settings, scope, today, hevyConnected, deadline, save, now = Date.now }) {
  let state = { links: {}, filled: {}, stamps: {}, ...cursor };
  if (!state.queue?.length) state.queue = stretches(state.upTo, today);
  else if (state.queuedOn !== today) state.queue = [stretches(today, today)[0], ...state.queue]; // left over from an earlier day
  state.queuedOn = today;
  const missing = new Set(missingScopes(scope));
  let changed = false;
  while (state.queue.length) {
    if (now() > deadline) return { more: true, changed };
    const [from, to] = state.queue[0];
    if (!missing.has('activity')) {
      const workouts = await readWorkouts({ db, client, settings, state, from, to, hevyConnected });
      changed ||= workouts.changed;
      state = { ...state, links: workouts.links, stamps: recentStamps({ ...state.stamps, ...workouts.stamps }, today) };
      changed = await readSteps({ db, client, from, to }) || changed;
    }
    if (!missing.has('sleep')) changed = await readSleep({ db, client, settings, from, to }) || changed;
    if (!missing.has('body')) {
      const [weights, rates, rows] = await Promise.all([client.weight(from, to), client.restingHeartRate(from, to), db.between('body_metrics', from, to)]);
      const plan = planBody({ userId: db.userId, provider: 'google_health', days: googleBody(weights, rates, settings), rows, filled: state.filled });
      changed = await applyBody(db, plan) || changed;
      state = { ...state, filled: plan.filled };
    }
    state = { ...state, queue: state.queue.slice(1) };
    if (!state.queue.length) state.upTo = today;
    await save(state);
  }
  return { more: false, changed };
}

/** Only workouts a sync may still read again need their upstream time remembered. */
const recentStamps = (stamps, today) => Object.fromEntries(Object.entries(stamps).filter(([, at]) => at >= addDays(today, -HISTORY_DAYS - RECENT_DAYS)));

async function readWorkouts({ db, client, settings, state, from, to, hevyConnected }) {
  const candidates = (await client.exercise(from, to)).map((p) => googleExercise(db.userId, p, settings)).filter(Boolean);
  const [rows, runs] = await Promise.all([
    db.between('workouts', addDays(from, -1), addDays(to, 1), candidates.map((c) => c.id)), db.between('runs', from, to),
  ]);
  const plan = planGoogle({ candidates, rows, runs, from, to, links: state.links, stamps: state.stamps, hevyConnected });
  await db.upsert('workouts', plan.workouts);
  await db.removeUnedited('workouts', plan.remove);
  return { ...plan, changed: plan.workouts.length + plan.remove.length > 0 };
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
  return plan.upsert.length + plan.remove.length > 0;
}
