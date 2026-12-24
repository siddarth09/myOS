/** The parts of Google's OAuth flow that need no network, kept apart so they can be tested. */

const SCOPE = 'https://www.googleapis.com/auth/googlehealth.';
/** What each scope brings, in the order the consent screen is described to Sid. */
export const SCOPES = {
  activity: `${SCOPE}activity_and_fitness.readonly`,
  sleep: `${SCOPE}sleep.readonly`,
  body: `${SCOPE}health_metrics_and_measurements.readonly`,
};

export const STATE_MINUTES = 10;
/** Where the callback may send the browser: the app itself, or a local copy of it. */
export const DEFAULT_RETURN_TO = 'https://siddarth09.github.io/myOS/,http://localhost:5173/,http://127.0.0.1:*/';

/**
 * The page to go back to, or null when it is not on the list. Entries are origins with a path the page must
 * be under; ':*' accepts any port. Query and fragment are dropped.
 * @param {unknown} value @param {string} [list] comma separated
 */
export function safeReturnTo(value, list = DEFAULT_RETURN_TO) {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) return null;
  const ok = list.split(',').map((s) => s.trim()).filter(Boolean).some((entry) => {
    const anyPort = entry.includes(':*');
    const plain = entry.replace(':*', '');
    if (!URL.canParse(plain)) return false;
    const allowed = new URL(plain);
    const path = allowed.pathname.endsWith('/') ? allowed.pathname : `${allowed.pathname}/`;
    return allowed.protocol === url.protocol && (anyPort ? allowed.hostname === url.hostname : allowed.host === url.host)
      && (url.pathname.startsWith(path) || `${url.pathname}/` === path);
  });
  return ok ? url.origin + url.pathname : null;
}

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async (text) => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));

/** @param {{ authUrl: string, clientId: string, redirectUri: string, state: string, challenge: string }} o */
export function consentUrl({ authUrl, clientId, redirectUri, state, challenge }) {
  const url = new URL(authUrl);
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: Object.values(SCOPES).join(' '),
    access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256',
  }).toString();
  return url.href;
}

/** Google lets people untick single permissions. @returns {string[]} keys of SCOPES that were not granted */
export function missingScopes(granted) {
  const have = new Set(String(granted ?? '').split(/\s+/));
  return Object.keys(SCOPES).filter((key) => !have.has(SCOPES[key]));
}

/** Where Google sends the browser back to. Inside the local stack SUPABASE_URL is a container name nobody outside can open. */
export function redirectUriFor(supabaseUrl, override) {
  const base = override || (new URL(supabaseUrl).hostname === 'kong' ? 'http://127.0.0.1:54321' : supabaseUrl);
  return `${base.replace(/\/$/, '')}/functions/v1/health-sync/callback`;
}
