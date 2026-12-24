/** Live redraws for Today, Weekly review, Money and Diet: quiet, and careful about focus, scroll and open tables. */
import { h } from '../dom.js';

const sheets = new Map();

/** Link css/views/<name>.css once. Resolves when it applies, or failed: an unstyled page still works. */
export function viewCss(name) {
  if (!sheets.has(name)) {
    const href = new URL(`../../../css/views/${name}.css`, import.meta.url).href;
    const link = [...document.querySelectorAll('link[rel="stylesheet"]')].find((l) => l.href === href);
    sheets.set(name, link?.sheet ? Promise.resolve() : new Promise((resolve) => {
      const el = link ?? h('link', { rel: 'stylesheet', href });
      el.addEventListener('load', resolve, { once: true });
      el.addEventListener('error', () => { sheets.delete(name); resolve(); }, { once: true });
      if (!link) document.head.append(el);
    }));
  }
  return sheets.get(name);
}

const FOCUSABLE = 'button, a[href], input, select, textarea, summary, [tabindex]';
/** data-focus names a control whose text changes when it is used. */
const nameOf = (el) => el.dataset.focus ?? `${el.tagName}|${el.getAttribute('aria-label') ?? el.closest('label')?.textContent ?? el.textContent}`;

function keepPlace(root) {
  const open = new Set([...root.querySelectorAll('details[open]')].map((d) => d.closest('section')?.querySelector('h2')?.textContent ?? ''));
  const active = root.contains(document.activeElement) ? document.activeElement : null;
  const key = active && nameOf(active);
  const nth = active ? [...root.querySelectorAll(FOCUSABLE)].filter((el) => nameOf(el) === key).indexOf(active) : -1;
  const scroll = window.scrollY;
  return () => {
    for (const d of root.querySelectorAll('details')) if (open.has(d.closest('section')?.querySelector('h2')?.textContent ?? '')) d.open = true;
    if (window.scrollY !== scroll) window.scrollTo(0, scroll);
    if (!active) return;
    if (active.isConnected) { active.focus({ preventScroll: true }); return; } // the control itself was kept
    const same = [...root.querySelectorAll(FOCUSABLE)].filter((el) => nameOf(el) === key);
    (same[nth] ?? same[0] ?? root.querySelector('h1'))?.focus({ preventScroll: true });
  };
}

/** Sync stamps change on every push; they are not something a page shows. */
const visible = (key, value) => (key === 'updated_at' || key === 'edited_at' ? undefined : value);

/**
 * Draw a view and keep it current. The old content stays until the new content is ready, and
 * nothing is redrawn when a sync brought no visible change.
 * @param {HTMLElement} root @param {object} repo
 * @param {{tables: string[], load: () => Promise<object>, draw: (data: object) => Array<Node|null|false>, styles?: string[], data?: object}} o
 *   load() must return plain data
 * @returns {Promise<{reload: () => Promise<void>, redraw: () => void, stop: () => void, stopped: () => boolean}>}
 */
export async function live(root, repo, { tables, load, draw, styles = [] }) {
  let [data] = await Promise.all([load(), ...styles.map(viewCss)]);
  let seen = JSON.stringify(data, visible);
  let stopped = false;
  let run = 0;

  const paint = () => {
    if (stopped) return;
    const restore = keepPlace(root);
    root.replaceChildren(...draw(data).flat().filter(Boolean));
    restore();
  };
  const reload = async () => {
    const mine = ++run;
    try {
      const next = await load();
      if (stopped || mine !== run) return;
      const text = JSON.stringify(next, visible);
      if (text === seen) return;
      seen = text;
      data = next;
      paint();
    } catch (err) {
      if (!stopped) console.error('The page did not refresh', err);
    }
  };
  paint();
  const off = repo.subscribe(tables, reload);
  // After midnight, "today" on an open page is stale.
  let day = repo.today();
  const onVisible = () => {
    if (document.visibilityState !== 'visible' || repo.today() === day) return;
    day = repo.today();
    reload();
  };
  document.addEventListener('visibilitychange', onVisible);
  return {
    reload, redraw: paint, stopped: () => stopped,
    stop() { stopped = true; off(); document.removeEventListener('visibilitychange', onVisible); },
  };
}
