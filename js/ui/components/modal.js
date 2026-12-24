/** Dialogs on the native <dialog>: focus trap, Escape and inert background come from the platform. */
import { h, field, formData, nextId } from '../dom.js';
import { icon } from './icon.js';
import { rehomeToasts } from './toast.js';

const open = new Set();

/** Close every open dialog, newest first. The router calls this when the page changes. */
export function closeAllModals() {
  for (const m of [...open].reverse()) m.close();
}

/** True while a dialog is open, so background refreshes can hold off. */
export const isModalOpen = () => open.size > 0;

/** @returns {HTMLButtonElement} */
export function button({ label, onClick, kind = 'ghost', icon: iconName, type = 'button', form, small, busyLabel }) {
  const el = h('button', { type, form, class: `btn btn--${kind}${small ? ' btn--sm' : ''}` }, iconName && icon(iconName, 20), h('span', null, label));
  if (onClick) {
    el.addEventListener('click', async (event) => {
      const result = onClick(event);
      if (!(result instanceof Promise)) return;
      const text = el.lastChild;
      el.disabled = true;
      el.setAttribute('aria-busy', 'true');
      if (busyLabel) text.textContent = busyLabel;
      try { await result; } finally {
        el.disabled = false;
        el.removeAttribute('aria-busy');
        text.textContent = label;
      }
    });
  }
  return el;
}

/**
 * Open a dialog. It is a centered panel on a laptop and a bottom sheet on a phone.
 * @param {object} o
 * @param {string} o.title
 * @param {Node|Node[]|string} o.body
 * @param {Array<Node|{label:string,onClick:Function,kind?:string,icon?:string}>} [o.actions] an onClick here does not close the dialog by itself
 * @param {() => void} [o.onClose] runs once, however it closes
 * @param {boolean} [o.wide]
 * @param {boolean} [o.guard] ask before Escape or the back gesture throws away typed text
 * @returns {{close: () => void, el: HTMLDialogElement}}
 */
export function openModal({ title, body, actions = [], onClose, wide = false, guard = true }) {
  const returnTo = document.activeElement;
  const titleId = nextId('dialog');
  let dirty = false;
  let closed = false;

  const el = h('dialog', { class: ['modal', wide && 'modal--wide'], 'aria-labelledby': titleId },
    h('div', { class: 'modal-inner' },
      h('header', { class: 'modal-head' },
        h('h2', { id: titleId, tabindex: '-1' }, title),
        h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': 'Close', on: { click: () => api.close() } }, icon('close'))),
      h('div', { class: 'modal-body' }, body),
      actions.length > 0 && h('footer', { class: 'modal-foot' }, actions.map((a) => (a instanceof Node ? a : a && button(a))))));

  const api = {
    el,
    close() {
      if (closed) return;
      closed = true;
      open.delete(api);
      if (el.open) el.close();
      rehomeToasts(el);
      el.remove();
      if (returnTo?.isConnected && returnTo !== document.body) returnTo.focus({ preventScroll: true });
      onClose?.();
    },
  };

  el.addEventListener('input', () => { dirty = true; });
  // A stray tap outside must not throw away typed text.
  let pressedOutside = false;
  el.addEventListener('pointerdown', (e) => { pressedOutside = e.target === el; });
  el.addEventListener('click', (e) => { if (e.target === el && pressedOutside && !dirty) api.close(); });
  el.addEventListener('close', () => api.close());
  // Escape on a keyboard, back on Android. A cancelled file picker bubbles the same event.
  el.addEventListener('cancel', async (e) => {
    if (e.target !== el || !dirty || !guard) return;
    e.preventDefault();
    if (await confirmDialog({ title: 'Discard what you typed?', confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true })) api.close();
  });

  document.body.append(el);
  open.add(api);
  el.showModal();
  rehomeToasts();
  // Start in the first control on a laptop; on touch, focusing it would throw up the keyboard.
  const first = matchMedia('(pointer: fine)').matches && el.querySelector('.modal-body :is(input:not([type="radio"]), select, textarea, button):not(:disabled)');
  (first || el.querySelector('h2')).focus({ preventScroll: true });
  return api;
}

/**
 * Ask before something that is hard to undo.
 * @param {{title:string, message?:string|Node, confirmLabel?:string, cancelLabel?:string, danger?:boolean, requireText?:string}} o
 *   requireText: the exact words to type before the button works (case and outer spaces ignored)
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, requireText }) {
  return new Promise((resolve) => {
    let answer = false;
    const norm = (s) => s.trim().toLowerCase();
    const formId = nextId('confirm');
    const confirm = button({ label: confirmLabel, kind: danger ? 'danger' : 'primary', type: 'submit', form: formId });
    const form = h('form', {
      id: formId, class: 'stack',
      on: { submit: (e) => { e.preventDefault(); if (confirm.disabled) return; answer = true; modal.close(); } },
    },
    message && (message instanceof Node ? message : h('p', { class: 'muted' }, message)),
    requireText && field({ label: `Type "${requireText}" to confirm`, name: 'confirm', required: true }));
    if (requireText) {
      confirm.disabled = true;
      form.addEventListener('input', () => { confirm.disabled = norm(form.elements.confirm.value) !== norm(requireText); });
    }
    const modal = openModal({
      title, body: form, guard: false,
      actions: [button({ label: cancelLabel, onClick: () => { modal.close(); } }), confirm],
      onClose: () => resolve(answer),
    });
    // Enter on an open dialog should not confirm by accident, so focus starts on Cancel.
    if (!requireText) modal.el.querySelector('.modal-foot .btn').focus();
  });
}

/**
 * Build a form from field specs.
 * A spec may set `wide: true` to span both columns. `false` entries are skipped; a Node is placed as it is.
 */
export function buildFields(fields, values = {}) {
  return fields.filter(Boolean).map((spec) => {
    if (spec instanceof Node) return spec;
    const el = field({ ...spec, value: values?.[spec.name] ?? spec.value });
    if (spec.wide || spec.type === 'textarea') el.classList.add('span-2');
    return el;
  });
}

/** Run a save and show a failure inside the form. @returns {Promise<boolean>} saved */
export async function submitForm(form, submitButton, onSubmit) {
  form.querySelector('.form-error')?.remove();
  submitButton.disabled = true;
  submitButton.setAttribute('aria-busy', 'true');
  try {
    await onSubmit(formData(form), form);
    return true;
  } catch (err) {
    const box = h('p', { class: 'form-error span-2', role: 'alert' }, err?.message || 'That did not save. Try again.');
    form.append(box);
    box.scrollIntoView({ block: 'nearest' });
    return false;
  } finally {
    submitButton.disabled = false;
    submitButton.removeAttribute('aria-busy');
  }
}

/**
 * A dialog with a form. Closes when onSubmit resolves; when it throws, the message is shown and the input is kept.
 * @param {object} o
 * @param {string} o.title
 * @param {object[]} o.fields field() specs, plus `wide`
 * @param {object} [o.values] initial values by field name
 * @param {string} [o.submitLabel]
 * @param {(data: object, form: HTMLFormElement) => Promise<any>} o.onSubmit
 * @param {() => Promise<any>} [o.onDelete] adds a Delete button, which asks first: do not ask again
 * @param {string} [o.deleteLabel] @param {string} [o.deleteMessage]
 * @returns {{close: () => void, el: HTMLDialogElement, form: HTMLFormElement}}
 */
export function formModal({ title, fields, values, submitLabel = 'Save', onSubmit, onDelete, deleteLabel = 'Delete', deleteMessage = 'This removes it from every device.', wide }) {
  const id = nextId('form');
  const submit = button({ label: submitLabel, kind: 'primary', type: 'submit', form: id });
  const form = h('form', { id, class: 'form-grid' }, buildFields(fields, values));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    if (await submitForm(form, submit, onSubmit)) modal.close();
  });
  const remove = onDelete ? button({
    label: deleteLabel, kind: 'danger',
    onClick: async () => {
      if (!await confirmDialog({ title: `${deleteLabel}?`, message: deleteMessage, confirmLabel: deleteLabel, danger: true })) return;
      if (await submitForm(form, submit, onDelete)) modal.close();
    },
  }) : null;
  remove?.classList.add('push-start');
  const modal = openModal({ title, body: form, wide, actions: [remove, submit].filter(Boolean) });
  return { ...modal, form };
}
