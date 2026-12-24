/** Supabase client and sign-in. */
import { createClient } from '../vendor.js';
import { LOCAL_LOGIN, SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

const STORAGE_KEY = 'athlete-os-auth';
const authListeners = new Set();
let instance = null;

// Read before supabase-js cleans the URL.
const landing = new URLSearchParams(globalThis.location?.search ?? '');
const landingHash = new URLSearchParams((globalThis.location?.hash ?? '').replace(/^#/, ''));
const hasSignInCode = landing.has('code');
// supabase-js leaves this in the browser that asked for the link; the link is useless without it.
const askedHere = hasSignInCode && storedText(`${STORAGE_KEY}-code-verifier`) !== null;
let leavingByChoice = false;

function storedText(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export const isConfigured = () => Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/** Why the sign-in link that opened this page did not work, or null. Ask only when nobody is signed in. */
export function authLinkError() {
  const refused = landing.get('error_description') ?? landingHash.get('error_description');
  if (refused) return /invalid|expired/i.test(refused) ? 'That sign-in link has expired or was already used' : refused;
  if (!hasSignInCode) return null;
  if (!askedHere) return 'That link was asked for in a different browser or app, so it cannot sign you in here. Open it in the browser where you typed your email, or start again in this one';
  return navigator.onLine ? 'That sign-in link did not work' : 'You are offline, so the sign-in link could not finish';
}

/** True when the last sign-out was asked for on this page, not forced by the server or another tab. */
export const signedOutByChoice = () => leavingByChoice;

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
    if (event === 'SIGNED_IN') leavingByChoice = false;
    // Offline with an expired token, supabase-js reports no session although one is stored.
    cb(session ?? (event === 'SIGNED_OUT' ? null : storedSession()), event);
  }, 0));
  return () => {
    authListeners.delete(cb);
    data.subscription.unsubscribe();
  };
}

/**
 * Local stack only: sign in as the owner without an email, creating the account on an empty database.
 * @returns {Promise<{ session: object | null, error: string | null }>}
 */
export async function signInLocally() {
  if (!LOCAL_LOGIN) return { session: null, error: null };
  const { auth } = client();
  let { data, error } = await auth.signInWithPassword(LOCAL_LOGIN);
  if (error?.code === 'invalid_credentials') ({ data, error } = await auth.signUp(LOCAL_LOGIN));
  if (!error) return { session: data.session, error: null };
  return {
    session: null,
    error: error.name === 'AuthRetryableFetchError' ? 'The local database is not running. Start it with "npx supabase start", then reload' : error.message,
  };
}

const UNREACHABLE = 'Could not reach the server. Check your connection and try again.';

/** Sign in without any email being sent. @param {string} email @param {string} password */
export async function signInWithPassword(email, password) {
  const { error } = await client().auth.signInWithPassword({ email: email.trim(), password });
  if (!error) return;
  if (error.code === 'invalid_credentials') throw new Error('That email and password do not match.');
  if (error.status === 429) throw new Error('Too many tries. Wait a few minutes and try again.');
  throw new Error(error.name === 'AuthRetryableFetchError' ? UNREACHABLE : error.message);
}

/** Set or replace the password of the signed-in account. @param {string} password */
export async function setPassword(password) {
  const { error } = await client().auth.updateUser({ password });
  if (!error) return;
  if (error.code === 'same_password') throw new Error('That is already your password.');
  if (error.code === 'reauthentication_needed') throw new Error('Sign out, sign in again, then set the password.');
  throw new Error(error.name === 'AuthRetryableFetchError' ? UNREACHABLE : error.message);
}

/** Email a sign-in link that returns to this page. @param {string} email */
export async function sendMagicLink(email) {
  const { error } = await client().auth.signInWithOtp({
    email: email.trim(),
    options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (!error) return;
  if (error.status === 429) throw new Error('No more sign-in emails for now; the limit can last an hour. Sign in with your password instead.');
  if (/signups not allowed/i.test(error.message)) throw new Error('This app is closed to new accounts. Use the email you first signed in with.');
  if (error.name === 'AuthRetryableFetchError') throw new Error(UNREACHABLE);
  throw new Error(error.message);
}

/** Sign out on this device. Works offline. Local data stays, readable only after signing in again. */
export async function signOut() {
  leavingByChoice = true;
  const { error } = await client().auth.signOut({ scope: 'local' });
  if (!error) return;
  // supabase-js keeps the session when it cannot reach the server.
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(`${STORAGE_KEY}-user`);
  for (const cb of [...authListeners]) cb(null, 'SIGNED_OUT');
}
