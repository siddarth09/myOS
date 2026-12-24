// health-sync: keeps workouts, sleep, body measurements, steps and daily health signals up to date from Hevy and Google Health.
//
// POST { "action": ... } with the user's JWT:
//   status                                          what is connected
//   connect_hevy  { api_key }
//   google_start  { client_id?, client_secret?, return_to }   200 { url }: open it to give consent. Without an id and
//                                                   secret, the stored ones are used.
//   sync                                            200 also has more: true while a long first import continues
//   disconnect    { provider, remove_data? }
// Every answer but google_start is { redirect_uri, providers: { hevy, google_health }, more?, changed? }.
// else { error: { code, message } }, where message can be shown to the user.
// GET /callback finishes Google's OAuth and sends the browser back to the app.
//
// Keys and tokens live in health_connections, which only this function reads. They are never returned or logged.
// Optional secrets: HEALTH_RETURN_TO (where the callback may lead, see oauth.js) and HEALTH_PUBLIC_URL (a custom domain).

import { inList, chunks, restClient, userDb } from './db.js';
import { googleClient, googleToken, syncGoogle } from './google.js';
import { hevyClient, syncHevy } from './hevy.js';
import { HttpError, ProviderError, request } from './http.js';
import { localDate } from './map.js';
import { consentUrl, DEFAULT_RETURN_TO, missingScopes, randomToken, redirectUriFor, safeReturnTo, SCOPES, sha256, STATE_MINUTES } from './oauth.js';

const CORS = {
  'Access-Control-Allow-Origin': '*', // Authorised by bearer token, never by cookie.
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const PROVIDERS = ['hevy', 'google_health'] as const;
type Provider = typeof PROVIDERS[number];
// deno-lint-ignore no-explicit-any
type Json = any;
type Db = ReturnType<typeof userDb>;

/** Start no new page after this long, so a call ends well inside the platform's limit. */
const HEVY_BUDGET_MS = 15_000;
const TOTAL_BUDGET_MS = 35_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new HttpError(500, 'misconfigured', `The server is missing ${name}.`);
  return value;
}

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  return legacy || JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default || env('SUPABASE_SERVICE_ROLE_KEY');
}

/** Provider addresses. Only the local stack may point them at a stand-in; on a hosted project the keys go to the real ones alone. */
function address(name: string, real: string): string {
  const local = ['kong', '127.0.0.1', 'localhost'].includes(new URL(env('SUPABASE_URL')).hostname);
  return (local && Deno.env.get(name)) || real;
}
const hevyUrl = () => address('HEVY_API_URL', 'https://api.hevyapp.com');
const googleUrl = () => address('GOOGLE_HEALTH_API_URL', 'https://health.googleapis.com');
const googleAuthUrl = () => address('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth');
const googleTokenUrl = () => address('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token');
const googleRevokeUrl = () => address('GOOGLE_REVOKE_URL', 'https://oauth2.googleapis.com/revoke');
const redirectUri = () => redirectUriFor(env('SUPABASE_URL'), Deno.env.get('HEALTH_PUBLIC_URL'));

/** Verifies the JWT with the Auth server and returns the caller's id. */
async function getUserId(req: Request): Promise<string> {
  const authorization = req.headers.get('Authorization') ?? '';
  if (!/^Bearer \S+$/i.test(authorization)) throw new HttpError(401, 'unauthorized', 'Sign in to sync health data.');
  const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, { headers: { Authorization: authorization, apikey: env('SUPABASE_ANON_KEY') } });
  const user = res.ok ? await res.json() : (await res.body?.cancel(), null);
  if (res.status >= 500) throw new HttpError(502, 'auth_unavailable', 'Could not check your sign-in. Try again.');
  if (typeof user?.id !== 'string') throw new HttpError(401, 'unauthorized', 'Sign in again to sync health data.');
  return user.id;
}

const connections = (db: Db): Promise<Json[]> => db.select('health_connections');
const one = async (db: Db, provider: Provider) => (await db.select('health_connections', { provider: `eq.${provider}` }))[0];
const update = (db: Db, provider: Provider, values: Json, extra = {}) =>
  db.patch('health_connections', { provider: `eq.${provider}`, select: 'provider', ...extra }, { ...values, updated_at: new Date().toISOString() });

/** What the app may know about the connections: never the secret, not even part of it. */
function describe(rows: Json[]) {
  const view = (provider: Provider) => {
    const row = rows.find((r) => r.provider === provider);
    // A Google setup that was started and never finished is not a connection.
    if (!row) return { status: 'none', last_synced_at: null, last_error: null };
    const secret = row.secret ?? {};
    return {
      status: row.status, last_synced_at: row.last_synced_at, last_error: row.last_error,
      ...(provider === 'google_health' && {
        has_client: Boolean(secret.client_id && secret.client_secret),
        missing: secret.refresh_token ? missingScopes(secret.scope) : [],
      }),
    };
  };
  return { redirect_uri: redirectUri(), providers: { hevy: view('hevy'), google_health: view('google_health') } };
}

const kept = (row: Json) => ({ links: row?.cursor?.links ?? {}, filled: row?.cursor?.filled ?? {} });

async function connectHevy(db: Db, body: Json) {
  const apiKey = typeof body.api_key === 'string' ? body.api_key.trim() : '';
  if (!/^[\w.-]{8,200}$/.test(apiKey)) throw new HttpError(400, 'bad_key', 'That does not look like a Hevy key. Copy the whole key and paste it again.');
  const profile = await hevyClient({ baseUrl: hevyUrl(), apiKey }).user();
  if (profile?.data?.is_pro === false) throw new HttpError(400, 'needs_pro', 'This Hevy account has no Hevy Pro, and Hevy gives its data only to Pro accounts.');
  const row = await one(db, 'hevy');
  await save(db, { provider: 'hevy', secret: { api_key: apiKey }, cursor: kept(row), status: 'connected', last_error: null });
}

const save = (db: Db, row: Json) => rest()('POST', 'health_connections', { on_conflict: 'user_id,provider', select: 'provider' }, {
  body: { user_id: db.userId, ...row, updated_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=representation',
});

/** Remember who is asking and hand out Google's consent page. A working connection stays as it is until the new one is ready. */
async function startGoogle(db: Db, body: Json) {
  const returnTo = safeReturnTo(body.return_to, Deno.env.get('HEALTH_RETURN_TO') || DEFAULT_RETURN_TO);
  if (!returnTo) throw new HttpError(400, 'bad_return', 'This address is not on the list of places Google may return to. Add it to the HEALTH_RETURN_TO secret.');
  const row = await one(db, 'google_health');
  const typed = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  let [clientId, clientSecret] = [typed(body.client_id), typed(body.client_secret)];
  if (!clientId && !clientSecret && row?.secret?.client_secret) [clientId, clientSecret] = [row.secret.client_id, row.secret.client_secret];
  if (!/^[\w-]+(\.[\w-]+)*\.apps\.googleusercontent\.com$/.test(clientId) || clientId.length > 200) {
    throw new HttpError(400, 'bad_client', 'The client ID ends in .apps.googleusercontent.com. Copy it again from Google Cloud.');
  }
  if (!/^[\w-]{10,200}$/.test(clientSecret)) throw new HttpError(400, 'bad_client', 'That does not look like a client secret. Copy it again from Google Cloud.');
  const [state, verifier] = [randomToken(), randomToken()];
  const oauth = {
    state_hash: await sha256(state), verifier, return_to: returnTo, client_id: clientId, client_secret: clientSecret,
    expires_at: new Date(Date.now() + STATE_MINUTES * 60_000).toISOString(),
  };
  await save(db, { provider: 'google_health', secret: { ...row?.secret, oauth } });
  return { url: consentUrl({ authUrl: googleAuthUrl(), clientId, redirectUri: redirectUri(), state, challenge: await sha256(verifier) }) };
}

/** Google's redirect. It carries no sign-in, so the single-use state is what says whose connection this is. */
async function finishGoogle(url: URL): Promise<Response> {
  const plain = (text: string) => new Response(text, { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  const stale = 'This sign-in link has expired or was already used. Go back to Athlete OS, open Settings and connect Google Health again.';
  const state = url.searchParams.get('state') ?? '';
  if (!/^[\w-]{43}$/.test(state)) return plain(stale);
  const filter = { provider: 'eq.google_health', 'secret->oauth->>state_hash': `eq.${await sha256(state)}` };
  const [row] = await rest()('GET', 'health_connections', { select: '*', ...filter });
  if (!row) return plain(stale);
  const { oauth, ...secret } = row.secret;
  // Used up before anything else happens. Of two requests with the same state, one finds nothing to change.
  const db = userDb(rest(), row.user_id);
  const [mine] = await db.patch('health_connections', { ...filter, select: 'provider' }, { secret });
  if (!mine) return plain(stale);

  const back = (result: string) => new Response(null, {
    status: 302, headers: { Location: `${oauth.return_to}#settings?health=${result}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
  if (Date.parse(oauth.expires_at) < Date.now()) return back('google_expired');
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error') || !code) return back('google_denied');
  try {
    const token = await googleToken(googleTokenUrl(), {
      grant_type: 'authorization_code', code, client_id: oauth.client_id, client_secret: oauth.client_secret, redirect_uri: redirectUri(), code_verifier: oauth.verifier,
    });
    if (!token.refresh_token) throw new ProviderError('no_refresh_token', 'Google gave access for one hour only. Connect again and confirm every screen.', { needsAction: true });
    if (missingScopes(token.scope).length === Object.keys(SCOPES).length) {
      throw new ProviderError('no_scopes', 'No permission was ticked on Google\'s screen. Connect again and tick all three.', { needsAction: true });
    }
    // Starting over reads the last 90 days again, which changes nothing that is already here.
    await update(db, 'google_health', {
      secret: { client_id: oauth.client_id, client_secret: oauth.client_secret, refresh_token: token.refresh_token, scope: token.scope },
      cursor: kept(row), status: 'connected', last_error: null,
    });
    return back('google_connected');
  } catch (err) {
    if (!(err instanceof ProviderError)) console.error('google connect failed', err instanceof Error ? err.name : 'unknown');
    if (!secret.refresh_token) {
      const message = err instanceof ProviderError ? err.message : 'Google Health could not be connected. Connect again.';
      await update(db, 'google_health', { secret: { ...secret, client_id: oauth.client_id, client_secret: oauth.client_secret }, status: 'error', last_error: message });
    }
    return back('google_failed');
  }
}

async function sync(db: Db) {
  const started = Date.now();
  const [rows, [settings]] = await Promise.all([connections(db), db.select('settings', { select: 'timezone,units', deleted_at: 'is.null' })]);
  const row = (provider: Provider) => rows.find((r) => r.provider === provider);
  const [hevy, google] = [row('hevy'), row('google_health')];
  const options = { timezone: settings?.timezone, units: settings?.units };
  let more = false;
  let changed = false;

  const run = async (provider: Provider, work: (save: (cursor: Json) => Promise<void>) => Promise<{ more: boolean; changed: boolean }>) => {
    try {
      const done = await work(async (cursor) => { await update(db, provider, { cursor }); });
      more ||= done.more;
      changed ||= done.changed;
      await update(db, provider, { status: 'connected', last_error: null, ...(!done.more && { last_synced_at: new Date().toISOString() }) });
    } catch (err) {
      // A refused database write would repeat for the other provider too, so it ends the sync.
      if (!(err instanceof ProviderError)) throw err;
      changed = true; // pages before the failure may have been written
      console.error('sync stopped', provider, err.code);
      await update(db, provider, { status: err.needsAction ? 'error' : 'connected', last_error: err.message });
    }
  };

  if (hevy?.secret?.api_key) {
    await run('hevy', (save) => syncHevy({
      db, client: hevyClient({ baseUrl: hevyUrl(), apiKey: hevy.secret.api_key }), cursor: hevy.cursor, settings: options,
      googleStamps: google?.cursor?.stamps ?? {}, deadline: started + HEVY_BUDGET_MS, save,
    }));
  }
  if (google?.secret?.refresh_token) {
    const { client_id, client_secret, refresh_token, scope } = google.secret;
    await run('google_health', async (save) => {
      const token = await googleToken(googleTokenUrl(), { grant_type: 'refresh_token', refresh_token, client_id, client_secret }).catch(async (err) => {
        // A dead token stays dead: forget it, unless Sid has connected again meanwhile.
        if (err.code === 'invalid_grant') await update(db, 'google_health', { secret: { client_id, client_secret } }, { updated_at: `eq.${google.updated_at}` });
        throw err;
      });
      return syncGoogle({
        db, client: googleClient({ baseUrl: googleUrl(), accessToken: token.access_token }), cursor: google.cursor, settings: options, scope,
        today: localDate(new Date().toISOString(), options.timezone), hevyConnected: Boolean(hevy?.secret?.api_key), deadline: started + TOTAL_BUDGET_MS, save,
      });
    });
  }
  return { ...describe(await connections(db)), more, changed };
}

async function disconnect(db: Db, body: Json) {
  const provider = body.provider as Provider;
  if (!PROVIDERS.includes(provider)) throw new HttpError(400, 'bad_request', 'Say which connection to end.');
  const [row] = await db.drop('health_connections', { provider: `eq.${provider}`, select: 'secret' });
  if (row?.secret?.refresh_token) {
    // Best effort. Access can also be removed at myaccount.google.com/connections.
    await request('Google', googleRevokeUrl(), { method: 'POST', body: new URLSearchParams({ token: row.secret.refresh_token }) }, { retryMs: 200 }).catch(() => null);
  }
  if (body.remove_data === true) await removeImported(db, provider);
}

/** Soft-deletes what a provider brought. The edit time stays, so connecting again brings it back. */
async function removeImported(db: Db, provider: Provider) {
  const [filters, values] = [{ source: `eq.${provider}`, deleted_at: 'is.null', select: 'id' }, { deleted_at: new Date().toISOString() }];
  const workouts: Json[] = await db.patch('workouts', filters, values);
  for (const ids of chunks(workouts.map((w) => w.id), 100)) await db.patch('workout_sets', { workout_id: inList(ids), deleted_at: 'is.null', select: 'id' }, values);
  for (const table of ['sleep_logs', 'body_metrics', 'step_logs', 'health_days']) await db.patch(table, filters, values);
}

const rest = () => restClient(env('SUPABASE_URL'), serviceKey());

async function act(db: Db, body: Json): Promise<unknown> {
  switch (body?.action) {
    case 'status': break;
    case 'connect_hevy': await connectHevy(db, body); break;
    case 'google_start': return startGoogle(db, body);
    case 'sync': return sync(db);
    case 'disconnect': await disconnect(db, body); break;
    default: throw new HttpError(400, 'bad_request', 'Unknown action.');
  }
  return describe(await connections(db));
}

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname.endsWith('/health-sync/callback')) return await finishGoogle(url);
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST.');
    const userId = await getUserId(req);
    return json(200, await act(userDb(rest(), userId), await req.json().catch(() => null)));
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: { code: err.code, message: err.message } });
    if (err instanceof ProviderError) return json(err.needsAction ? 400 : 503, { error: { code: err.code, message: err.message } });
    console.error('health-sync failed', err instanceof Error ? err.name : 'unknown'); // the message can quote a URL or a body
    return json(500, { error: { code: 'internal', message: 'Something went wrong syncing health data. Try again.' } });
  }
}

Deno.serve(handle);
