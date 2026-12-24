/** Stand-ins for Hevy and Google, just strict enough to catch a wrong request. Each key or grant opens its own world. */
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const SCOPE = 'https://www.googleapis.com/auth/googlehealth.';
export const ALL_SCOPES = ['activity_and_fitness', 'sleep', 'health_metrics_and_measurements'].map((s) => `${SCOPE}${s}.readonly`).join(' ');

/** What one account holds at both providers. Tests change it to act as the phone. */
export const world = (over = {}) => ({
  hevyKey: randomUUID(), clientId: `${randomUUID()}.apps.googleusercontent.com`, clientSecret: `GOCSPX-${randomUUID().replaceAll('-', '')}`,
  workouts: [], deleted: [], measurements: [], exercise: [], sleep: [], weight: [], rates: [], steps: [], signals: {}, heart: [], refuse: [], scope: ALL_SCOPES, deny: false, dead: false, calls: [], secrets: [], ...over,
});

export async function mockProviders() {
  const worlds = [];
  const [codes, refresh, access] = [new Map(), new Map(), new Map()];
  const faults = [];
  const expect = (ok, what) => { if (!ok) faults.push(what); };

  function hevy(req, url) {
    const w = worlds.find((x) => x.hevyKey === req.headers['api-key']);
    if (!w) return [401, { error: 'Invalid api key' }];
    const [path, page, size] = [url.pathname.slice(5), Number(url.searchParams.get('page')), Number(url.searchParams.get('pageSize'))];
    w.calls.push(`hevy ${path} ${page || ''}`.trim());
    if (path === '/v1/user/info') return [200, { data: { id: 'u1', name: 'sid', is_pro: true } }];
    expect(size > 0 && size <= 10, `Hevy page size ${size}`);
    const list = (key, all) => {
      const count = Math.max(1, Math.ceil(all.length / size));
      return page > count ? [404, { error: 'Page not found' }] : [200, { page, page_count: count, [key]: all.slice((page - 1) * size, page * size) }];
    };
    if (path === '/v1/workouts') return list('workouts', w.workouts);
    if (path === '/v1/body_measurements') return list('body_measurements', w.measurements);
    if (path === '/v1/workouts/events') {
      const since = Date.parse(url.searchParams.get('since'));
      expect(Number.isFinite(since), 'events without since');
      return list('events', [...w.workouts.filter((x) => Date.parse(x.updated_at) >= since).map((workout) => ({ type: 'updated', workout })),
        ...w.deleted.filter((x) => Date.parse(x.deleted_at) >= since).map((x) => ({ type: 'deleted', ...x }))]);
    }
    return [404, {}];
  }

  function consent(url) {
    const q = Object.fromEntries(url.searchParams);
    const w = worlds.find((x) => x.clientId === q.client_id);
    expect(w && q.access_type === 'offline' && q.prompt === 'consent' && q.response_type === 'code' && q.code_challenge_method === 'S256' && q.scope === ALL_SCOPES, 'consent request');
    const back = new URL(q.redirect_uri);
    back.searchParams.set('state', q.state);
    const code = randomUUID();
    if (w.deny) back.searchParams.set('error', 'access_denied');
    else back.searchParams.set('code', code);
    codes.set(code, { w, challenge: q.code_challenge, redirect: q.redirect_uri });
    w.lastCallback = back.href;
    return back.href;
  }

  function token(form) {
    const f = Object.fromEntries(new URLSearchParams(form));
    let w;
    if (f.grant_type === 'authorization_code') {
      const grant = codes.get(f.code);
      codes.delete(f.code);
      if (!grant || grant.redirect !== f.redirect_uri || createHash('sha256').update(f.code_verifier).digest('base64url') !== grant.challenge) return [400, { error: 'invalid_grant' }];
      ({ w } = grant);
    } else w = refresh.get(f.refresh_token);
    if (!w || w.dead) return [400, { error: 'invalid_grant', error_description: `Token ${f.refresh_token} has been expired or revoked.` }];
    if (w.clientId !== f.client_id || w.clientSecret !== f.client_secret) return [401, { error: 'invalid_client' }];
    const [accessToken, refreshToken] = [`ya29.${randomUUID()}`, `1//${randomUUID()}`];
    access.set(accessToken, w);
    w.secrets.push(accessToken);
    if (f.grant_type !== 'authorization_code') return [200, { access_token: accessToken, expires_in: 3599, scope: w.scope, token_type: 'Bearer' }];
    refresh.set(refreshToken, w);
    w.secrets.push(refreshToken);
    return [200, { access_token: accessToken, refresh_token: refreshToken, expires_in: 3599, scope: w.scope, token_type: 'Bearer' }];
  }

  const DATA = {
    'exercise/dataPoints:reconcile': ['exercise', 25, (p) => p.exercise.interval.startTime, 'exercise.interval.civil_start_time'],
    'sleep/dataPoints:reconcile': ['sleep', 25, (p) => p.sleep.interval.endTime, 'sleep.interval.civil_end_time'],
    'weight/dataPoints:reconcile': ['weight', 1000, (p) => p.weight.sampleTime.physicalTime, 'weight.sample_time.civil_time'],
    'daily-resting-heart-rate/dataPoints:reconcile': ['rates', 1000, (p) => iso(p.dailyRestingHeartRate.date), 'daily_resting_heart_rate.date'],
  };
  /** Types with daily totals, and the longest range of one request. */
  const ROLLED = {
    steps: 90, distance: 90, floors: 90, altitude: 90, 'active-zone-minutes': 90, 'active-minutes': 14, 'active-energy-burned': 90, 'total-calories': 14,
    'time-in-heart-rate-zone': 90, 'run-vo2-max': 90, 'body-fat': 90,
  };
  const DAILY = ['daily-vo2-max', 'daily-heart-rate-variability', 'daily-oxygen-saturation', 'daily-respiratory-rate', 'daily-sleep-temperature-derivations'];
  const iso = (d) => `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;

  function google(req, url, body) {
    const w = access.get(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]);
    if (!w) return [401, { error: { code: 401, status: 'UNAUTHENTICATED' } }];
    const path = url.pathname.replace('/google/v4/users/me/dataTypes/', '');
    w.calls.push(`google ${path}`);
    const [type, method] = path.split('/dataPoints:');
    if (w.refuse.includes(type)) return [400, { error: { code: 400, status: 'INVALID_ARGUMENT' } }];
    if (path === 'heart-rate/dataPoints:rollUp') {
      const { range, windowSize } = JSON.parse(body);
      expect(windowSize === '300s' && Date.parse(range.endTime) - Date.parse(range.startTime) <= 14 * 86400000, 'heart rate roll-up');
      return [200, { rollupDataPoints: w.heart.filter((x) => x.startTime >= range.startTime && x.endTime <= range.endTime) }];
    }
    if (method === 'dailyRollUp') {
      const { range, windowSizeDays } = JSON.parse(body);
      const length = (Date.parse(iso(range.end.date)) - Date.parse(iso(range.start.date))) / 86400000;
      expect(ROLLED[type] && windowSizeDays === 1 && length <= ROLLED[type], `roll-up of ${type} over ${length} days`);
      const all = type === 'steps' ? w.steps : w.signals[type] ?? [];
      return [200, { rollupDataPoints: all.filter((s) => iso(s.civilStartTime.date) >= iso(range.start.date) && iso(s.civilStartTime.date) < iso(range.end.date)) }];
    }
    if (DAILY.includes(type)) {
      const field = `${type.replaceAll('-', '_')}.date`;
      const [, name, from, to] = /^(\S+) >= "([\d-]+)" AND \1 < "([\d-]+)"$/.exec(url.searchParams.get('filter')) ?? [];
      expect(method === 'reconcile' && name === field, `${type} filter ${url.searchParams.get('filter')}`);
      const date = (p) => iso(Object.values(p)[0].date);
      return [200, { dataPoints: (w.signals[type] ?? []).filter((p) => date(p) >= from && date(p) < to) }];
    }
    const [key, max, when, field] = DATA[path] ?? [];
    expect(key, `unknown Google path ${path}`);
    if (!key) return [404, {}];
    const size = Number(url.searchParams.get('pageSize'));
    expect(size > 0 && size <= max, `${key} page size ${size}`);
    const [, name, from, name2, to] = /^(\S+) >= "([\d-]+)" AND (\S+) < "([\d-]+)"$/.exec(url.searchParams.get('filter')) ?? [];
    expect(name === field && name2 === field, `${key} filter ${url.searchParams.get('filter')}`);
    const all = w[key].filter((p) => when(p).slice(0, 10) >= from && when(p).slice(0, 10) < to);
    const start = Number(url.searchParams.get('pageToken') || 0);
    return [200, { dataPoints: all.slice(start, start + size), ...(start + size < all.length && { nextPageToken: String(start + size) }) }];
  }

  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, 'http://mock');
    if (url.pathname === '/consent') { res.writeHead(302, { Location: consent(url) }).end(); return; }
    const [status, answer] = url.pathname.startsWith('/hevy/') ? hevy(req, url) : url.pathname.startsWith('/google/') ? google(req, url, body)
      : url.pathname === '/token' ? token(body) : url.pathname === '/revoke' ? (refresh.delete(new URLSearchParams(body).get('token')) ? [200, {}] : [400, {}]) : [404, {}];
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
  });
  await new Promise((resolve) => { server.listen(0, '0.0.0.0', resolve); }); // the function runs in a container
  const { port } = server.address();
  const inside = `http://host.docker.internal:${port}`;
  return {
    faults,
    add: (over) => { const w = world(over); worlds.push(w); w.secrets.push(w.hevyKey, w.clientSecret); return w; },
    granted: (w) => [...refresh.values()].includes(w),
    env: {
      HEVY_API_URL: `${inside}/hevy`, GOOGLE_HEALTH_API_URL: `${inside}/google`, GOOGLE_TOKEN_URL: `${inside}/token`, GOOGLE_REVOKE_URL: `${inside}/revoke`,
      GOOGLE_AUTH_URL: `http://127.0.0.1:${port}/consent`, // opened by the browser
    },
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
