/** Service worker registration, the update prompt, and the install prompt. */
import { toast } from './components/toast.js';

let deferredInstall = null;
const installListeners = new Set();

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  installListeners.forEach((fn) => fn(true));
});
window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  installListeners.forEach((fn) => fn(false));
});

/** Told whether the browser can install the app right now. @returns {() => void} unsubscribe */
export function onInstallable(fn) {
  installListeners.add(fn);
  fn(Boolean(deferredInstall));
  return () => installListeners.delete(fn);
}

/** Show the browser's install dialog. */
export async function promptInstall() {
  const prompt = deferredInstall;
  if (!prompt) return;
  deferredInstall = null;
  await prompt.prompt();
  installListeners.forEach((fn) => fn(false));
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let reloadWanted = false;
  let hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadWanted) location.reload();
    else if (hadController) {
      // Views load on demand, and from now on they would come from the new version. Start fresh instead of mixing.
      window.addEventListener('hashchange', () => location.reload(), { once: true });
      toast('Updated in another tab.', { actionLabel: 'Reload', onAction: () => location.reload(), duration: 0 });
    }
    hadController = true;
  });

  const offer = (worker) => toast('New version ready.', {
    actionLabel: 'Reload', duration: 0,
    onAction: () => { reloadWanted = true; worker.postMessage({ type: 'SKIP_WAITING' }); },
  });

  try {
    const registration = await navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url));
    if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
      });
    });
    // Libraries the install could not fetch, the PDF reader included, get another chance.
    navigator.serviceWorker.ready.then(({ active }) => { if (navigator.onLine) active?.postMessage({ type: 'WARM_LIBRARIES' }); });
    // An installed app can stay open for days, so look for updates when it comes back to the front.
    let lastCheck = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 3600000) return;
      lastCheck = Date.now();
      registration.update().catch(() => {});
    });
  } catch (err) {
    console.warn('Offline support is off: the service worker did not register.', err);
  }
}
