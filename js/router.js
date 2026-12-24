/**
 * Hash router: #career, #offer?application=<id>. Views load on first visit.
 * Each visit gets a fresh root element, so a slow view that finishes late draws into a detached node.
 */
import { h, mount } from './ui/dom.js';
import { ROUTES } from './ui/routes.js';
import { button, closeAllModals } from './ui/components/modal.js';

const DEFAULT_ROUTE = 'dashboard';

/** @returns {{name: string, params: Record<string,string>, known: boolean}} */
export function parseHash(hash) {
  const [raw = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const known = Object.hasOwn(ROUTES, raw);
  return { name: known ? raw : DEFAULT_ROUTE, params: Object.fromEntries(new URLSearchParams(query)), known };
}

/**
 * Go to a route. @param {string} route e.g. 'career' or 'offer' @param {Record<string, any>} [params] empty values are dropped
 */
export function navigate(route, params = {}) {
  const kept = Object.entries(params).filter(([, v]) => v !== null && v !== undefined && v !== '');
  const query = new URLSearchParams(kept).toString();
  location.hash = `#${String(route).replace(/^#/, '')}${query ? `?${query}` : ''}`;
}

function errorPanel(err, retry) {
  const missing = err instanceof TypeError && /import|module|fetch/i.test(err.message) && !navigator.onLine;
  return h('section', { class: 'panel', role: 'alert' },
    h('h1', { tabindex: '-1' }, missing ? 'This page is not saved for offline use yet' : 'This page did not load'),
    h('p', { class: 'muted' }, missing ? 'Connect once and open it again. Your data is safe on this device.' : 'Your data is safe. Try again, or go back to today.'),
    !missing && h('details', { class: 'small muted' }, h('summary', null, 'Technical detail'), h('p', null, String(err?.message ?? err))),
    h('div', { class: 'btn-row' }, button({ label: 'Try again', kind: 'primary', onClick: () => { retry(); } }),
      button({ label: 'Go to today', onClick: () => { navigate(DEFAULT_ROUTE); } })));
}

/**
 * @param {object} o
 * @param {HTMLElement} o.outlet
 * @param {object} o.repo passed to every view
 * @param {(name: string) => void} [o.onChange] called as soon as the route is known
 * @returns {{refresh: () => Promise<void>, stop: () => void, current: () => string|null}}
 */
export function startRouter({ outlet, repo, onChange }) {
  let visit = 0;
  let cleanup = null;
  let current = null;

  function runCleanup() {
    const fn = cleanup;
    cleanup = null;
    try { fn?.(); } catch (err) { console.error('View cleanup failed', err); }
  }

  async function show({ moveFocus, keepScroll = false }) {
    const id = ++visit;
    const { name, params, known } = parseHash(location.hash);
    if (!known && location.hash) history.replaceState(null, '', `#${DEFAULT_ROUTE}`);
    const route = ROUTES[name];
    current = name;
    onChange?.(name);
    document.title = `${route.title} · Athlete OS`;
    outlet.setAttribute('aria-busy', 'true');

    const root = h('div', { class: 'view', dataset: { view: name } });
    const scroll = window.scrollY;
    try {
      const view = await import(`./ui/views/${route.module}.js`);
      if (id !== visit) return;
      runCleanup();
      mount(outlet, root);
      if (!keepScroll) window.scrollTo(0, 0);
      const done = await view.render(root, { params, repo, navigate });
      const leave = typeof done === 'function' ? done : null;
      if (id !== visit) { leave?.(); return; }
      cleanup = leave;
    } catch (err) {
      if (id !== visit) return;
      console.error(`View "${name}" failed`, err);
      runCleanup();
      if (!root.isConnected) mount(outlet, root);
      mount(root, errorPanel(err, () => show({ moveFocus: true })));
    }
    outlet.removeAttribute('aria-busy');
    if (keepScroll) window.scrollTo(0, scroll);
    if (moveFocus && !document.querySelector('dialog[open]')) {
      const heading = root.querySelector('h1');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
  }

  const onHash = () => { closeAllModals(); show({ moveFocus: true }); };
  window.addEventListener('hashchange', onHash);
  show({ moveFocus: false });

  return {
    refresh: () => show({ moveFocus: false, keepScroll: true }),
    current: () => current,
    stop() {
      visit++;
      window.removeEventListener('hashchange', onHash);
      closeAllModals();
      runCleanup();
    },
  };
}
