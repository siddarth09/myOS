/** Account and sync status. */
import { h, mount } from '../dom.js';
import { button, confirmDialog, panel, toast } from '../components/index.js';
import { discardFailed, onStatus, retryFailed, syncNow } from '../../db/sync.js';
import { getSession, signOut } from '../../db/remote.js';
import { discardWarning, errorHelp, errorTitle, statusText } from '../sync-status.js';
import { discardOfferDraft } from './offer-drop.js';

let latest = { state: 'syncing', queued: 0, lastSyncedAt: null, errors: [] };
/** Changes on this device that the server does not have yet. */
export const unsent = () => latest.queued + latest.errors.filter((e) => e.seq !== null && e.seq !== undefined).length;
export const changes = (n) => `${n} ${n === 1 ? 'change' : 'changes'}`;

const capital = (text) => text[0].toUpperCase() + text.slice(1);
const stamp = (iso) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
const attempt = (fn) => async () => {
  try { await fn(); } catch (err) { toast(err.message || 'That did not work. Try again.', { kind: 'error' }); }
};

/** @returns {{ el: HTMLElement, stop: () => void }} */
export function syncPanel() {
  const line = h('p', { class: 'sync-line', role: 'status' });
  const meta = h('p', { class: 'muted small' });
  const errors = h('div');
  const now = button({ label: 'Sync now', kind: 'primary', icon: 'sync', busyLabel: 'Syncing…', onClick: attempt(syncNow) });
  const retry = button({ label: 'Retry failed changes', busyLabel: 'Retrying…', onClick: attempt(retryFailed) });
  let drawnErrors;
  const stop = onStatus((status) => {
    latest = status;
    line.textContent = statusText(status);
    meta.textContent = [
      status.lastSyncedAt ? `Last synced ${stamp(status.lastSyncedAt)}.` : 'Not synced on this device yet.',
      status.queued > 0 && status.state !== 'offline' && `${changes(status.queued)} waiting to send.`,
      status.state === 'offline' && 'Changes are saved here and sent when you are back online.',
    ].filter(Boolean).join(' ');
    retry.hidden = !status.errors.some((e) => e.seq !== null && e.seq !== undefined);
    const key = JSON.stringify(status.errors);
    if (key === drawnErrors) return;
    drawnErrors = key;
    mount(errors, status.errors.length > 0 && h('div', { class: 'rows' }, status.errors.map(errorRow)));
  });
  return { el: panel({ title: 'Sync' }, h('div', null, line, meta), errors, h('div', { class: 'btn-row' }, now, retry)), stop };
}

function errorRow(error) {
  const { message, seq } = error;
  const canDiscard = seq !== null && seq !== undefined;
  return h('div', { class: 'row' },
    h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, capital(errorTitle(error))), h('div', { class: 'row-meta' }, message), errorHelp(error) && h('p', { class: 'small' }, errorHelp(error))),
    canDiscard && button({
      label: 'Discard', kind: 'danger', small: true,
      onClick: attempt(async () => {
        const sure = await confirmDialog({ title: 'Discard this change?', message: discardWarning(error), confirmLabel: 'Discard change', danger: true });
        if (sure) await discardFailed(seq);
      }),
    }));
}

/** @returns {Promise<{ el: HTMLElement }>} */
export async function accountPanel(repo) {
  const session = await getSession();
  const leave = attempt(async () => {
    const waiting = unsent();
    const sure = await confirmDialog({
      title: waiting ? `${changes(waiting)} not sent yet` : 'Sign out?',
      message: waiting
        ? 'They stay on this device and are sent the next time you sign in here. To send them first, cancel and use Sync now.'
        : 'Everything is saved to your account. You need an email link to sign back in.',
      confirmLabel: 'Sign out', danger: waiting > 0,
    });
    if (!sure) return;
    await discardOfferDraft(repo);
    await signOut();
  });
  return {
    el: panel({ title: 'Account' },
      h('p', null, 'Signed in as ', h('strong', { class: 'account-email' }, session?.user?.email ?? 'your account'), '.'),
      h('div', null, button({ label: 'Sign out', onClick: leave }))),
  };
}
