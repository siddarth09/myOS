/** Header sync indicator: a shape and words for each state. Tap for detail, retry and discard. */
import { h, svg, mount } from './dom.js';
import { onStatus, syncNow, retryFailed, discardFailed } from '../db/sync.js';
import { signOut } from '../db/remote.js';
import { button, confirmDialog, openModal } from './components/modal.js';
import { toast } from './components/toast.js';

const SHAPES = {
  synced: () => svg('circle', { cx: 7, cy: 7, r: 4.5, fill: 'currentColor' }),
  syncing: () => svg('path', { d: 'M7 1.5a5.5 5.5 0 0 1 0 11M7 5v4', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4 }),
  offline: () => svg('rect', { x: 2, y: 2, width: 10, height: 10, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }),
  error: () => svg('path', { d: 'M7 0l7 13H0zM6.2 5v4h1.6V5zM6.2 10v1.6h1.6V10z', fill: 'currentColor', 'fill-rule': 'evenodd' }),
};

const changes = (n) => `${n} ${n === 1 ? 'change' : 'changes'}`;

export function statusText({ state, queued = 0 }) {
  if (state === 'offline') return queued ? `Offline — ${changes(queued)} queued` : 'Offline';
  return { synced: 'Synced', syncing: 'Syncing…', error: 'Sync error' }[state] ?? 'Starting sync';
}

function lastSynced(iso) {
  if (!iso) return 'Not synced on this device yet.';
  return `Last synced ${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))}.`;
}

const EXPLAIN = {
  synced: 'Everything on this device is saved to your account.',
  syncing: 'Sending and fetching changes.',
  offline: 'Keep going. Changes are saved here and sent when you are back online.',
  error: 'Some changes were not accepted. They are still saved on this device.',
};

/** A refused gate change is not one entry: say what state the device is in and the way out. */
const RPC = {
  confirm_offer: {
    title: 'Offer confirmation',
    help: 'Your goals are open on this device only. New runs and plan sessions wait here until the offer is accepted. Correct the detail named above under Edit details, or retry.',
    link: ['Open the offer', '#offer'],
    discard: 'The offer and its letter are removed from this device, your goals are sealed again, and training plan sessions that were not sent are dropped. Runs and other logs stay.',
  },
  revoke_offer: { title: 'Revoking the offer', help: 'Your goals are sealed on this device only.', discard: 'The offer counts as confirmed again and your goals reopen.' },
  set_manual_unlock: { title: 'Manual unlock', help: 'The change applies on this device only.', discard: 'Manual unlock goes back to what your account has.' },
};

/** @param {{ table: string|null, rpc?: string|null }} error */
export const errorTitle = ({ table, rpc }) => RPC[rpc]?.title ?? words(table);
export const errorHelp = ({ rpc }) => RPC[rpc]?.help ?? null;
export const discardWarning = ({ rpc }) => RPC[rpc]?.discard ?? 'It is removed from this device and the version in your account comes back.';

const words = (table) => String(table ?? 'entry').replaceAll('_', ' ');

/** @returns {{el: HTMLElement, stop: () => void}} */
export function syncStatus() {
  let status = { state: 'syncing', queued: 0, lastSyncedAt: null, errors: [] };
  let detail = null;
  const shape = h('span', { class: 'sync-shape' });
  const text = h('span', { class: 'sync-text' });
  const el = h('button', { type: 'button', class: 'sync-status', on: { click: showDetail } }, shape, text);

  function detailBody() {
    const errors = status.errors ?? [];
    return h('div', { class: 'stack' },
      h('p', null, h('strong', null, statusText(status)), h('br'), h('span', { class: 'muted' }, EXPLAIN[status.state] ?? '')),
      h('p', { class: 'muted small' }, lastSynced(status.lastSyncedAt), status.queued > 0 && ` ${changes(status.queued)} waiting to send.`),
      errors.length > 0 && h('div', { class: 'rows' }, errors.map((e) => h('div', { class: 'row' },
        h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, errorTitle(e)), h('div', { class: 'row-meta' }, e.message),
          errorHelp(e) && h('p', { class: 'small' }, errorHelp(e), RPC[e.rpc].link && [' ', h('a', { href: RPC[e.rpc].link[1], on: { click: () => detail?.modal.close() } }, RPC[e.rpc].link[0])])),
        // Unsent changes stay on this device through a new sign-in.
        e.seq === null && /sign in again/i.test(e.message) && button({ label: 'Sign in again', small: true, onClick: () => signOut() }),
        e.seq !== undefined && e.seq !== null && button({
          label: 'Discard', kind: 'danger', small: true,
          onClick: async () => {
            if (await confirmDialog({ title: 'Discard this change?', message: discardWarning(e), confirmLabel: 'Discard change', danger: true })) await discardFailed(e.seq);
          },
        })))));
  }

  function showDetail() {
    const holder = h('div', null, detailBody());
    const run = (fn) => async () => { try { await fn(); } catch (err) { toast(err.message, { kind: 'error' }); } };
    const modal = openModal({
      title: 'Sync', body: holder, onClose: () => { detail = null; },
      actions: [button({ label: status.errors?.length ? 'Retry' : 'Sync now', kind: 'primary', busyLabel: 'Syncing…', onClick: run(async () => { if (status.errors?.length) await retryFailed(); await syncNow(); }) })],
    });
    detail = { modal, redraw: () => mount(holder, detailBody()) };
  }

  function draw() {
    el.dataset.state = status.state;
    mount(shape, svg('svg', { viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': 'true' }, (SHAPES[status.state] ?? SHAPES.syncing)()));
    text.textContent = statusText(status);
    el.setAttribute('aria-label', `${statusText(status)}. Show sync detail`);
    detail?.redraw();
  }
  draw();
  let announced = '';
  const stop = onStatus((next) => {
    // Once per distinct problem: automatic retries pass through 'syncing' and back.
    const problem = next.state === 'error' ? (next.errors ?? []).map((e) => `${e.seq}${e.message}`).join() || 'error' : '';
    if (next.state === 'synced') announced = '';
    if (problem && problem !== announced) {
      announced = problem;
      toast('Sync error. Your changes are still saved on this device.', { kind: 'error', actionLabel: 'See detail', onAction: showDetail });
    }
    status = next;
    draw();
  });
  return { el, stop };
}
