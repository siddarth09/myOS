/**
 * Hevy and Google Health, through the health-sync Edge Function. Keys go up once and never come back;
 * imported rows arrive through the normal pull. Nothing here is needed to start or use the app.
 */
import { SUPABASE_URL } from '../config.js';
import { currentUserId, getDb, getMeta, isOpen, setMeta } from './local.js';
import { client } from './remote.js';
import { syncNow } from './sync.js';

const HOUR_MS = 3600000;
const META = 'health';
/** A long first import takes a few calls; the rest continues at the next sync. */
const MAX_ROUNDS = 40;

const NONE = { status: 'none', last_synced_at: null, last_error: null };
const EMPTY = { redirect_uri: `${SUPABASE_URL}/functions/v1/health-sync/callback`, providers: { hevy: NONE, google_health: NONE } };

/** unreachable: online, but the function gave no answer. Before it is deployed that is the normal state. */
let state = { ...EMPTY, known: false, syncing: false, unreachable: false, error: null };
const listeners = new Set();

function publish(patch) {
  state = { ...state, ...patch };
  for (const cb of [...listeners]) cb(state);
}

/**
 * @param {(state: { redirect_uri: string, providers: Record<'hevy'|'google_health', { status: 'none'|'pending'|'connected'|'error', last_synced_at: string|null,
 *   last_error: string|null, has_client?: boolean, missing?: string[] }>, known: boolean, syncing: boolean, unreachable: boolean, error: string|null }) => void} cb
 * @returns {() => void} unsubscribe
 */
export function onHealth(cb) {
  listeners.add(cb);
  cb(state);
  return () => listeners.delete(cb);
}

const connected = (s = state) => Object.values(s.providers).some((p) => ['connected', 'error'].includes(p.status));

async function call(body) {
  if (!navigator.onLine) throw new Error('You are offline. Connect to the internet and try again.');
  const { data, error } = await client().functions.invoke('health-sync', { body });
  if (!error) return data;
  const detail = error.context?.json ? await error.context.json().catch(() => null) : null;
  if (detail?.error?.message) throw new Error(detail.error.message);
  throw Object.assign(new Error('The health-sync function did not answer. If it is not deployed yet, run "supabase functions deploy health-sync".'), { unreachable: true });
}

/** Take over the function's answer and keep it for the next offline start. */
async function accept({ redirect_uri, providers }) {
  publish({ redirect_uri, providers, known: true, unreachable: false, error: null });
  if (isOpen()) await setMeta(getDb(), META, { ...await getMeta(getDb(), META), redirect_uri, providers });
  return state;
}

/** Ask what is connected. Never throws: the outcome is in the state. */
export async function healthStatus() {
  if (!navigator.onLine) return state;
  try {
    return await accept(await call({ action: 'status' }));
  } catch (err) {
    publish(err.unreachable ? { unreachable: true, error: null } : { error: err.message });
    return state;
  }
}

/** @param {string} key */
export const connectHevy = async (key) => accept(await call({ action: 'connect_hevy', api_key: key }));

/**
 * @param {{ clientId?: string, clientSecret?: string }} [o] without them the function uses the ones it already has
 * @returns {Promise<string>} Google's consent page, to open in this tab
 */
export async function startGoogle({ clientId, clientSecret } = {}) {
  const { url } = await call({ action: 'google_start', client_id: clientId, client_secret: clientSecret, return_to: location.origin + location.pathname });
  return url;
}

/** @param {'hevy'|'google_health'} provider @param {{ removeData?: boolean }} [o] */
export async function disconnectHealth(provider, { removeData = false } = {}) {
  await accept(await call({ action: 'disconnect', provider, remove_data: removeData }));
  if (removeData) await syncNow();
}

let running = null; // { force, done }

/**
 * Import what is new, then pull it. Without force it does nothing within an hour of the last try.
 * One at a time, across tabs too. Never throws.
 * @param {{ force?: boolean }} [o]
 */
export function syncHealth({ force = false } = {}) {
  if (running && (running.force || !force)) return running.done;
  const before = running?.done;
  const mine = { force };
  mine.done = (async () => {
    await before;
    try {
      await oneAtATime(() => run(force));
    } catch (err) {
      if (isOpen()) publish(err.unreachable ? { unreachable: true, error: null } : { error: err.message || 'Health data did not sync. Try again.' });
    }
    if (running === mine) running = null;
    if (state.syncing) publish({ syncing: false });
  })();
  running = mine;
  return mine.done;
}

function oneAtATime(fn) {
  if (!navigator.locks || !isOpen()) return fn();
  return navigator.locks.request(`athlete-os-health-${currentUserId()}`, fn);
}

async function run(force) {
  if (!isOpen() || !navigator.onLine) return;
  const db = getDb();
  const saved = await getMeta(db, META);
  if (!force && Date.now() - (saved?.triedAt ?? 0) < HOUR_MS) return;
  const here = () => isOpen() && getDb() === db; // still the same account
  await setMeta(db, META, { ...saved, triedAt: Date.now() });
  publish({ syncing: force || connected() });
  for (let round = 0; round < MAX_ROUNDS && here(); round++) {
    const answer = await call({ action: 'sync' });
    if (!here()) return;
    await accept(answer);
    if (answer.changed) await syncNow();
    if (!answer.more) return;
  }
}

/** Sync on start, when the app comes back into view and when the connection returns. @returns {() => void} stop */
export function startHealthSync() {
  let stopped = false;
  state = { ...EMPTY, known: false, syncing: false, unreachable: false, error: null };
  const kick = () => { if (!stopped && document.visibilityState === 'visible') syncHealth(); };
  getMeta(getDb(), META).then((saved) => {
    if (!stopped && saved?.providers && !state.known) publish({ redirect_uri: saved.redirect_uri, providers: saved.providers, known: true });
    kick();
  }).catch(() => {}); // signed out again at once
  window.addEventListener('online', kick);
  document.addEventListener('visibilitychange', kick);
  return () => {
    stopped = true;
    window.removeEventListener('online', kick);
    document.removeEventListener('visibilitychange', kick);
  };
}
