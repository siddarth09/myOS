/**
 * Service worker: the app shell and pinned libraries, available offline.
 * Data is never cached here. IndexedDB holds it, and requests to Supabase pass straight through.
 */
// The deploy workflow replaces this with the commit hash. Bump it by hand if you host another way.
const CACHE_VERSION = 'v4';

// tests/core/sw-precache.test.js keeps this list equal to the files on disk.
// Rewrite it with: UPDATE_PRECACHE=1 node --test tests/core/sw-precache.test.js
const PRECACHE = [
  'assets/body.bin',
  'assets/fonts/archivo-latin-wdth.woff2',
  'assets/fonts/inter-latin.woff2',
  'assets/fonts/jetbrains-mono-latin-500.woff2',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/icon-maskable-512.png',
  'assets/icons/icon-maskable.svg',
  'assets/icons/icon.svg',
  'css/base.css',
  'css/components.css',
  'css/instruments.css',
  'css/layout.css',
  'css/overlays.css',
  'css/theme.css',
  'css/tokens.css',
  'css/views/bike.css',
  'css/views/career.css',
  'css/views/dashboard.css',
  'css/views/diet.css',
  'css/views/ebc.css',
  'css/views/fitness.css',
  'css/views/habits.css',
  'css/views/half.css',
  'css/views/mind.css',
  'css/views/money.css',
  'css/views/offer-drop.css',
  'css/views/recovery.css',
  'css/views/review.css',
  'css/views/settings.css',
  'index.html',
  'js/config-seed.js',
  'js/config.js',
  'js/core/auto-habits.js',
  'js/core/baseline.js',
  'js/core/diet-guard.js',
  'js/core/food.js',
  'js/core/funnel.js',
  'js/core/gate.js',
  'js/core/money.js',
  'js/core/muscles.js',
  'js/core/offer-parse-money.js',
  'js/core/offer-parse.js',
  'js/core/plan-ebc-text.js',
  'js/core/plan-ebc.js',
  'js/core/plan-half.js',
  'js/core/progress.js',
  'js/core/score.js',
  'js/core/streaks.js',
  'js/core/training-match.js',
  'js/db/bus.js',
  'js/db/clock.js',
  'js/db/cycle.js',
  'js/db/errors.js',
  'js/db/files.js',
  'js/db/gate-actions.js',
  'js/db/habit-ticks.js',
  'js/db/health.js',
  'js/db/local.js',
  'js/db/pull.js',
  'js/db/push.js',
  'js/db/remote.js',
  'js/db/repo.js',
  'js/db/schema.js',
  'js/db/status.js',
  'js/db/sync-core.js',
  'js/db/sync.js',
  'js/db/tables.js',
  'js/db/transfer-core.js',
  'js/db/transfer.js',
  'js/db/write.js',
  'js/main.js',
  'js/router.js',
  'js/ui/applications.js',
  'js/ui/components/chart-parts.js',
  'js/ui/components/charts.js',
  'js/ui/components/icon.js',
  'js/ui/components/index.js',
  'js/ui/components/modal.js',
  'js/ui/components/panel.js',
  'js/ui/components/quicklog-forms.js',
  'js/ui/components/quicklog.js',
  'js/ui/components/ring-cluster.js',
  'js/ui/components/ring.js',
  'js/ui/components/sealed-card.js',
  'js/ui/components/sparkline.js',
  'js/ui/components/toast.js',
  'js/ui/daily-meals.js',
  'js/ui/day-score.js',
  'js/ui/dom.js',
  'js/ui/goal-progress.js',
  'js/ui/hologram/hologram.js',
  'js/ui/hologram/shaders.js',
  'js/ui/live.js',
  'js/ui/meal-estimate.js',
  'js/ui/meal-slots.js',
  'js/ui/pwa.js',
  'js/ui/routes.js',
  'js/ui/savings.js',
  'js/ui/seen-seals.js',
  'js/ui/shell.js',
  'js/ui/sync-status.js',
  'js/ui/training-plans.js',
  'js/ui/views/bike-forms.js',
  'js/ui/views/bike.js',
  'js/ui/views/career-board.js',
  'js/ui/views/career-funnel.js',
  'js/ui/views/career-outreach.js',
  'js/ui/views/career-people.js',
  'js/ui/views/career.js',
  'js/ui/views/dashboard-parts.js',
  'js/ui/views/dashboard-score.js',
  'js/ui/views/dashboard.js',
  'js/ui/views/diet-forms.js',
  'js/ui/views/diet.js',
  'js/ui/views/ebc-checklists.js',
  'js/ui/views/ebc-feet.js',
  'js/ui/views/ebc-plan.js',
  'js/ui/views/ebc-trek.js',
  'js/ui/views/ebc.js',
  'js/ui/views/fitness-body-map.js',
  'js/ui/views/fitness-body.js',
  'js/ui/views/fitness-editor.js',
  'js/ui/views/fitness-recovery.js',
  'js/ui/views/fitness-stats.js',
  'js/ui/views/fitness-steps.js',
  'js/ui/views/fitness.js',
  'js/ui/views/habits-form.js',
  'js/ui/views/habits-kit.js',
  'js/ui/views/habits-stats.js',
  'js/ui/views/habits.js',
  'js/ui/views/half-plan.js',
  'js/ui/views/half-race.js',
  'js/ui/views/half-run-form.js',
  'js/ui/views/half-shared.js',
  'js/ui/views/half-watch.js',
  'js/ui/views/half.js',
  'js/ui/views/health-source.js',
  'js/ui/views/login.js',
  'js/ui/views/mind-forms.js',
  'js/ui/views/mind.js',
  'js/ui/views/money-forms.js',
  'js/ui/views/money-import.js',
  'js/ui/views/money-match.js',
  'js/ui/views/money.js',
  'js/ui/views/more.js',
  'js/ui/views/offer-drop-done.js',
  'js/ui/views/offer-drop-form.js',
  'js/ui/views/offer-drop-read.js',
  'js/ui/views/offer-drop.js',
  'js/ui/views/review-form.js',
  'js/ui/views/review-stats.js',
  'js/ui/views/review.js',
  'js/ui/views/settings-data.js',
  'js/ui/views/settings-gate.js',
  'js/ui/views/settings-health.js',
  'js/ui/views/settings-sync.js',
  'js/ui/views/settings.js',
  'js/ui/views/setup.js',
  'js/ui/views/train.js',
  'js/util/dates.js',
  'js/util/format.js',
  'js/util/id.js',
  'js/vendor.js',
  'manifest.webmanifest',
  'offline.html',
];

// The same URLs as js/vendor.js (also tested). Modules they import are found and cached with them.
const VENDOR = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm',
  'https://cdn.jsdelivr.net/npm/dexie@4.4.7/dist/dexie.min.mjs',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs',
];

const PREFIX = 'athlete-os-';
const SHELL_CACHE = `${PREFIX}shell-${CACHE_VERSION}`;
// Named after the pinned versions, so libraries survive an app update unless one changed.
const VENDOR_CACHE = `${PREFIX}vendor-${[...new Set(VENDOR.map((url) => url.match(/([^/]+@[\d.]+)/)[1]))].join('_')}`;
const VENDOR_ORIGIN = 'https://cdn.jsdelivr.net';
const IS_LOCAL = ['localhost', '127.0.0.1'].includes(self.location.hostname);
const MATCH = { ignoreVary: true };

const scoped = (path) => new URL(path, self.registration.scope).href;

/** Fetch and store one file, trying twice. @returns {Promise<Response|null>} null when it could not be saved */
async function store(cache, url, init) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, init);
      if (response.ok) {
        await cache.put(url, response.clone());
        return response;
      }
      if (response.status < 500) break;
    } catch { /* try again */ }
  }
  console.warn('Not saved for offline use:', url);
  return null;
}

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  // 'reload' skips the browser's HTTP cache, which could still hold the previous release.
  const saved = await Promise.all(PRECACHE.map((path) => store(cache, scoped(path), { cache: 'reload' })));
  // All or nothing: a gap would later be filled from a newer release and mix two versions. The old one stays until this works.
  const missing = PRECACHE.filter((_, i) => !saved[i]);
  if (missing.length) {
    await caches.delete(SHELL_CACHE);
    throw new Error(`Install stopped, ${missing.length} files missing: ${missing.slice(0, 5).join(', ')}`);
  }
}

/** Cache a library and, for CDN bundles, the modules it imports. */
async function storeVendor(cache, url, seen = new Set()) {
  if (seen.has(url)) return;
  seen.add(url);
  const response = await cache.match(url, MATCH) ?? await store(cache, url, { mode: 'cors', credentials: 'omit' });
  if (!response || !url.endsWith('/+esm')) return;
  const code = await response.clone().text();
  const imports = [...code.matchAll(/(?:from|import)\s*\(?\s*["'](\/npm\/[^"']+)["']/g)].map((m) => VENDOR_ORIGIN + m[1]);
  await Promise.all(imports.map((next) => storeVendor(cache, next, seen)));
}

async function warmVendor() {
  const cache = await caches.open(VENDOR_CACHE);
  const seen = new Set();
  await Promise.all(VENDOR.map((url) => storeVendor(cache, url, seen)));
}

self.addEventListener('install', (event) => {
  // No skipWaiting: the page offers "New version ready" and the user picks the moment.
  event.waitUntil(Promise.all([precacheShell(), warmVendor()]));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== SHELL_CACHE && n !== VENDOR_CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'WARM_LIBRARIES') event.waitUntil(warmVendor());
});

/** Shell files come from this version's cache. On localhost the network goes first, so edits show at once. */
async function shellResponse(request, key) {
  const cache = await caches.open(SHELL_CACHE);
  if (IS_LOCAL) {
    try {
      const fresh = await fetch(key, { cache: 'no-cache' });
      if (fresh.ok) await cache.put(key, fresh.clone());
      return fresh;
    } catch { /* offline: fall through to the cache */ }
  }
  const cached = await cache.match(key, MATCH);
  if (cached) return cached;
  try {
    return await fetch(request); // not part of the app, so not kept
  } catch (err) {
    if (request.mode === 'navigate') {
      const fallback = await cache.match(scoped('offline.html'), MATCH);
      if (fallback) return fallback;
    }
    throw err;
  }
}

async function vendorResponse(event) {
  const cache = await caches.open(VENDOR_CACHE);
  const { url } = event.request;
  // Versions are pinned, so a saved copy never goes stale.
  const cached = await cache.match(url, MATCH);
  if (cached) return cached;
  const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (response.ok) event.waitUntil(cache.put(url, response.clone()));
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === VENDOR_ORIGIN && url.pathname.startsWith('/npm/')) {
    event.respondWith(vendorResponse(event));
    return;
  }
  // Everything else off this site, Supabase included, is left to the network.
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;

  // Sign-in links arrive as ./?code=…; the query matters to the page, not to the cache.
  const bare = url.origin + url.pathname;
  const isApp = bare === self.registration.scope || bare === scoped('index.html');
  event.respondWith(shellResponse(request, isApp ? scoped('index.html') : bare));
});
