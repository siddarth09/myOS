/**
 * Boot: configured? signed in? then sync and router. Modules load inside try/catch so a missing
 * network on the very first visit shows a message instead of a blank page.
 */
import { h, mount } from './ui/dom.js';
import { brandMark } from './ui/components/icon.js';
import { button } from './ui/components/modal.js';
import { registerServiceWorker } from './ui/pwa.js';

const root = document.getElementById('app');
/** The signed-in app: { userId, teardown }, or null. */
let running = null;
/** Bumped on each change of screen, so a slow start cannot draw over a newer one. */
let screen = 0;

const gatehouse = (...children) => h('main', { class: 'gatehouse' }, h('div', { class: 'gatehouse-inner stack' },
  h('span', { class: 'wordmark' }, brandMark(30), 'Athlete OS'), children));

function showFatal(err) {
  console.error('Athlete OS did not start', err);
  const offline = !navigator.onLine;
  mount(root, gatehouse(
    h('h1', null, offline ? 'Connect once to finish setup' : 'Athlete OS did not start'),
    h('p', { class: 'muted' }, offline
      ? 'This device has not saved the app for offline use yet. Connect to the internet and reload.'
      : 'Reload the page. If it keeps happening, check your connection or any blocker that stops cdn.jsdelivr.net.'),
    !offline && h('details', { class: 'small muted' }, h('summary', null, 'Technical detail'), h('p', null, String(err?.message ?? err))),
    h('div', null, button({ label: 'Reload', kind: 'primary', onClick: () => { location.reload(); } }))));
}

/** Drop what a sign-in link leaves in the address, keeping real routes. */
function cleanUrl() {
  const url = new URL(location.href);
  for (const key of ['code', 'error', 'error_code', 'error_description', 'sb']) url.searchParams.delete(key);
  if (/(^#|&)(access_token|error|error_code|sb)=/.test(url.hash) || url.hash === '#') url.hash = '';
  if (url.href !== location.href) history.replaceState(null, '', url.href);
}

async function showView(name, params = {}) {
  const id = ++screen;
  const { render } = await import(`./ui/views/${name}.js`);
  if (id !== screen) return;
  const host = h('main', { class: 'gatehouse' });
  mount(root, host);
  await render(host, { params });
}

/** Wait for the first download on a new device. Resolves when every table is in. */
function firstSync(repo, sync) {
  return new Promise((resolve) => {
    const line = h('p', { class: 'muted', role: 'status' }, 'Fetching your goals, plans and logs. This happens once per device.');
    const actions = h('div', { class: 'btn-row' });
    mount(root, gatehouse(h('h1', null, 'First sync'), line, actions));
    const retry = button({ label: 'Try again', kind: 'primary', onClick: () => sync.retryFailed() });
    let finished = false;
    const check = async () => {
      // Rejects only when signing out closed the database underneath.
      if (finished || !await repo.isLoaded().catch(() => false)) return;
      finished = true;
      stopStatus();
      stopData();
      resolve();
    };
    const stopData = repo.subscribe(['settings'], check);
    const stopStatus = sync.onStatus((s) => {
      if (s.state === 'offline') line.textContent = 'You are offline. Connect to the internet once to load your data.';
      else if (s.state === 'error') line.textContent = s.errors?.[0]?.message ?? 'The first sync did not finish.';
      else line.textContent = 'Fetching your goals, plans and logs. This happens once per device.';
      mount(actions, ['offline', 'error'].includes(s.state) && retry);
      queueMicrotask(check);
    });
    check();
  });
}

async function enter(session) {
  const id = ++screen;
  const app = { userId: session.user.id, teardown: () => {} };
  running = app;
  const [{ repo }, sync, { createShell }, { startRouter }, { startScoreKeeper }, { startHealthSync }] = await Promise.all([
    import('./db/repo.js'), import('./db/sync.js'), import('./ui/shell.js'), import('./router.js'), import('./ui/day-score.js'), import('./db/health.js'),
  ]);
  if (id !== screen) return;
  app.teardown = () => sync.stopSync();
  await sync.startSync(app.userId);
  if (id !== screen) return;
  if (!await repo.isLoaded()) await firstSync(repo, sync);
  if (id !== screen) return;

  const stopScores = startScoreKeeper(repo);
  const shell = createShell(root, { repo });
  const router = startRouter({ outlet: shell.outlet, repo, onChange: shell.setActive });
  const stopHealth = startHealthSync();
  // The gate can open or close from another device: redraw a page that shows the wrong side of it.
  let { open } = await repo.gateState();
  const stopGate = repo.subscribe(['offers', 'settings', 'goals'], async () => {
    const next = (await repo.gateState()).open;
    if (next === open) return;
    open = next;
    if (router.current() !== 'offer' && (shell.outlet.querySelector('.sealed-view') || !open)) router.refresh();
  });
  app.teardown = () => {
    stopHealth();
    stopGate();
    stopScores();
    router.stop();
    shell.destroy();
    return sync.stopSync();
  };
}

async function leave() {
  const app = running;
  running = null;
  const { signedOutByChoice } = await import('./db/remote.js');
  await app?.teardown();
  await showView('login', signedOutByChoice() ? {} : {
    notice: 'You were signed out. Anything not sent yet is still on this device and syncs when you sign in with the same email.',
  });
}

async function boot() {
  const remote = await import('./db/remote.js');
  if (!remote.isConfigured()) {
    await showView('setup');
    return;
  }
  // Read before cleaning the address: supabase-js needs ?code= to finish a sign-in link.
  const linkError = remote.authLinkError();
  let session = await remote.getSession();
  cleanUrl();
  let localError = null;
  if (!session) ({ session, error: localError } = await remote.signInLocally());
  if (session) await enter(session);
  else await showView('login', { error: linkError ?? localError });

  remote.onAuthChange((next) => {
    if (next && running?.userId === next.user.id) return;
    if (next && running) location.reload(); // another account signed in from another tab
    else if (next) enter(next).catch(showFatal);
    else if (running) leave().catch(showFatal);
  });
}

registerServiceWorker();
boot().catch(showFatal);
