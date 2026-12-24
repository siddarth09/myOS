/** Supabase client and sign-in. */
import { createClient } from '../vendor.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

const STORAGE_KEY = 'athlete-os-auth';
const authListeners = new Set();
let instance = null;

// Read before supabase-js cleans the URL.
const landing = new URLSearchParams(globalThis.location?.search ?? '');
const landingHash = new URLSearchParams((globalThis.location?.hash ?? '').replace(/^#/, ''));
const hasSignInCode = landing.has('code');

export const isConfigured = () => Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/** Why a magic link failed ("Email link is invalid or has expired"), or null. */
export const authLinkError = () => landing.get('error_description') ?? landingHash.get('error_description');

/** Requests give up after a while, so a dead connection cannot stall the sync queue. */
function fetchWithTimeout(input, init = {}) {
  // File transfers and AI extraction are legitimately slow.
  const isSlow = /\/(storage|functions)\/v1\//.test(String(input?.url ?? input));
  const timeout = AbortSignal.timeout(isSlow ? 180000 : 30000);
  const signal = init.signal && AbortSignal.any ? AbortSignal.any([init.signal, timeout]) : init.signal ?? timeout;
  return fetch(input, { ...init, signal });
}

/** The shared Supabase client. */
export function client() {
  if (!isConfigured()) throw new Error('Supabase is not configured. Fill in SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js.');
  instance ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    // PKCE returns ?code=…, which leaves the hash to the router.
    auth: { storageKey: STORAGE_KEY, flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    global: { fetch: fetchWithTimeout },
  });
  return instance;
}

function storedSession() {
  try {
    const session = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return session?.user?.id && session.refresh_token ? session : null;
  } catch {
    return null;
  }
}

/**
 * Who is signed in. Answers from storage without waiting for the network, even when the access
 * token has expired; the sync engine refreshes or rejects it later.
 * @returns {Promise<{ user: { id: string, email?: string } } | null>}
 */
export async function getSession() {
  if (!isConfigured()) return null;
  const supabase = client();
  const stored = hasSignInCode ? null : storedSession();
  if (stored) return stored;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/** A session the server should accept. error is set when it could not be refreshed. */
export async function freshSession() {
  const { data, error } = await client().auth.getSession();
  return { session: data.session, error };
}

/** @param {(session: object | null, event: string) => void} cb @returns {() => void} unsubscribe */
export function onAuthChange(cb) {
  if (!isConfigured()) return () => {};
  authListeners.add(cb);
  // Deferred: supabase-js deadlocks if a listener calls back into auth synchronously.
  const { data } = client().auth.onAuthStateChange((event, session) => setTimeout(() => {
    if (!authListeners.has(cb)) return;
    // Offline with an expired token, supabase-js reports no session although one is stored.
    cb(session ?? (event === 'SIGNED_OUT' ? null : storedSession()), event);
  }, 0));
  return () => {
    authListeners.delete(cb);
    data.subscription.unsubscribe();
  };
}

/** Email a sign-in link that returns to this page. @param {string} email */
export async function sendMagicLink(email) {
  const { error } = await client().auth.signInWithOtp({
    email: email.trim(),
    options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (!error) return;
  if (error.status === 429) throw new Error('Too many sign-in emails. Wait a minute and try again.');
  if (error.name === 'AuthRetryableFetchError') throw new Error('Could not reach the server. Check your connection and try again.');
  throw new Error(error.message);
}

/** Sign out on this device. Works offline. Local data stays, readable only after signing in again. */
export async function signOut() {
  const { error } = await client().auth.signOut({ scope: 'local' });
  if (!error) return;
  // supabase-js keeps the session when it cannot reach the server.
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(`${STORAGE_KEY}-user`);
  for (const cb of [...authListeners]) cb(null, 'SIGNED_OUT');
}
