/** Used by the Half marathon, Everest and Bike views: live redraws, dates, and small save helpers. */
import { h, mount } from '../dom.js';
import { confirmDialog, toast } from '../components/index.js';
import { viewStyle } from './career-style.js';
import { formatDay } from '../../util/dates.js';

export { viewStyle };

export const LONG_DATE = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };
export const SHORT_DATE = { month: 'short', day: 'numeric' };

/** 'Oct 5–11' or 'Sep 28 – Oct 4'. */
export function formatRange(from, to) {
  if (from === to) return formatDay(from, SHORT_DATE);
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${formatDay(from, SHORT_DATE)}–${Number(to.slice(8))}`
    : `${formatDay(from, SHORT_DATE)} – ${formatDay(to, SHORT_DATE)}`;
}

/** '3 days', '1 day'. */
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const nameOf = (el) => el.getAttribute('aria-label') || el.textContent.trim() || el.closest('label')?.textContent.trim();

/** Put focus back on the control that had it, found again by its key or its name. */
function keepFocus(root, redraw) {
  const active = root.contains(document.activeElement) ? document.activeElement : null;
  const key = active?.dataset.key;
  const name = active && !key ? nameOf(active) : null;
  redraw();
  if (!active) return;
  const match = [...root.querySelectorAll(active.tagName)].find((el) => (key ? el.dataset.key === key : name && nameOf(el) === name));
  match?.focus({ preventScroll: true });
}

/**
 * Draw a view and draw it again when its tables change. Data loads before anything is replaced, so nothing
 * flashes and the page keeps its scroll position.
 * @param {HTMLElement} root
 * @param {{ repo: object, tables: string[], draw: (o: { first: boolean, redraw: () => Promise<void> }) => Promise<Node[]> }} o
 * @returns {Promise<() => void>} cleanup
 */
export async function liveView(root, { repo, tables, draw }) {
  let left = false;
  let running = null;
  let again = false;
  let first = true;
  const once = async () => {
    const nodes = await draw({ first, redraw });
    if (left) return;
    keepFocus(root, () => mount(root, nodes));
    first = false;
  };
  function redraw() {
    if (running) { again = true; return running; }
    running = (async () => {
      do { again = false; await once(); } while (again && !left);
    })().finally(() => { running = null; });
    return running;
  }
  await redraw();
  const stop = repo.subscribe(tables, () => {
    if (!left) redraw().catch((err) => { console.error('View did not refresh', err); });
  });
  return () => { left = true; stop(); };
}

/** Run a save from a button, showing a failure in plain words. @returns {Promise<boolean>} */
export async function attempt(fn, okMessage) {
  try {
    await fn();
    if (okMessage) toast(okMessage, { kind: 'ok' });
    return true;
  } catch (err) {
    toast(err?.message || 'That did not save. Try again.', { kind: 'error' });
    return false;
  }
}

/** Ask, delete, confirm. */
export async function askAndDelete({ title, message, confirmLabel = 'Delete', done }, remove) {
  if (!await confirmDialog({ title, message, confirmLabel, danger: true })) return;
  await attempt(remove, done);
}

/** A short amber or plain notice with optional buttons. */
export const notice = ({ title, body, actions = [], warn = false }) => h('section', { class: ['banner', 'train-notice', warn && 'banner--warn'] },
  h('div', { class: 'train-notice-text' }, h('h2', null, title), [body].flat().filter(Boolean).map((line) => h('p', { class: 'small' }, line))),
  actions.length > 0 && h('div', { class: 'btn-row' }, actions));
