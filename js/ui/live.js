/** Shared by the views: styles, quiet redraws that keep focus, scroll and open tables, and one-tap saves. */
import { h } from './dom.js';
import { toast } from './components/toast.js';

/** Load css/views/<name>.css once. Resolves when it applies, so a view never flashes unstyled; if it fails, the plain page still works. */
export function viewStyle(name) {
  const href = new URL(`../../css/views/${name}.css`, import.meta.url).href;
  const present = [...document.querySelectorAll('link[rel="stylesheet"]')].find((l) => l.href === href);
  if (present?.sheet) return Promise.resolve();
  const link = present ?? h('link', { rel: 'stylesheet', href });
  if (!present) document.head.append(link);
  return new Promise((resolve) => {
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', resolve, { once: true });
    setTimeout(resolve, 3000); // it may have failed before anyone listened
  });
}

/** Run a save that has no form around it, and say so when it fails. @returns {Promise<boolean>} */
export async function attempt(work, okMessage) {
  try {
    await work();
    if (okMessage) toast(okMessage, { kind: 'ok' });
    return true;
  } catch (err) {
    toast(err?.message || 'That did not save. Try again.', { kind: 'error' });
    return false;
  }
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
  // null: stay at the newest end
  const scrolled = [...root.querySelectorAll('.scroll-x')].map((el) => (el.scrollLeft > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2 ? el.scrollLeft : null));
  return () => {
    [...root.querySelectorAll('.scroll-x')].forEach((el, i) => { el.scrollLeft = scrolled[i] ?? (el.querySelector('.heatmap') ? el.scrollWidth : 0); });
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
  let [data] = await Promise.all([load(), ...styles.map(viewStyle)]);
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
