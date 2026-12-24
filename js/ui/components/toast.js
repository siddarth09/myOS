import { h } from '../dom.js';
import { icon } from './icon.js';

const ICONS = { info: 'info', ok: 'check', warn: 'alert', error: 'alert' };
let host;

function getHost() {
  if (host?.isConnected) return host;
  host = h('div', { class: 'toasts', popover: 'manual', role: 'region', 'aria-label': 'Notifications' },
    h('div', { class: 'toasts-polite', role: 'status' }), h('div', { class: 'toasts-alert', role: 'alert' }));
  return host;
}

/**
 * Put the host above any dialog opened since. A modal dialog makes everything outside it inert, so
 * while one is open the toasts live inside it; otherwise their buttons would not work.
 */
function raise(el) {
  const home = [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.body;
  if (el.parentNode !== home) home.append(el);
  if (!el.showPopover) return;
  if (el.matches(':popover-open')) el.hidePopover();
  el.showPopover();
}

/** Called when a dialog opens, and before one is removed. @param {Element} [leaving] the dialog going away */
export function rehomeToasts(leaving) {
  if (!host?.querySelector('.toast')) {
    if (leaving?.contains(host)) host.remove();
    return;
  }
  raise(host);
}

/**
 * Show a short message. Stays longer when there is something to press or to read twice.
 * @param {string} message
 * @param {{kind?: 'info'|'ok'|'warn'|'error', actionLabel?: string, onAction?: Function, duration?: number}} [o]
 *   duration in ms; 0 keeps it until dismissed
 * @returns {() => void} dismiss
 */
export function toast(message, { kind = 'info', actionLabel, onAction, duration } = {}) {
  const container = getHost();
  const life = duration ?? (kind === 'error' || actionLabel ? 8000 : 4000);
  let timer;
  const dismiss = () => {
    clearTimeout(timer);
    el.remove();
    if (!container.querySelector('.toast') && container.matches(':popover-open')) container.hidePopover();
  };
  const start = () => { if (life) timer = setTimeout(dismiss, life); };
  const pause = () => clearTimeout(timer);
  const el = h('div', { class: `toast toast--${kind}`, on: { pointerenter: pause, pointerleave: start, focusin: pause, focusout: start } },
    icon(ICONS[kind] ?? 'info', 20),
    h('span', { class: 'toast-text' }, message),
    actionLabel && h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: () => { dismiss(); onAction?.(); } } }, actionLabel),
    h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': 'Dismiss', on: { click: dismiss } }, icon('close', 18)));
  const lane = container.querySelector(kind === 'error' ? '.toasts-alert' : '.toasts-polite');
  while (container.querySelectorAll('.toast').length >= 3) container.querySelector('.toast').remove();
  raise(container);
  lane.append(el);
  start();
  return dismiss;
}
