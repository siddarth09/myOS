/** The quick-log sheet: pick a type, fill a short form, done. Sealed types are not listed. */
import { h, mount, nextId } from '../dom.js';
import { repo } from '../../db/repo.js';
import { isUnlocked } from '../../core/gate.js';
import { icon } from './icon.js';
import { toast } from './toast.js';
import { button, buildFields, openModal, submitForm } from './modal.js';
import { QUICK_TYPES } from './quicklog-forms.js';

let current = null;

/**
 * @param {string} [initialType] run, workout, meditation, meal, water, expense, habit or application: opens that form directly
 */
export async function openQuickLog(initialType) {
  if (current) return;
  current = 'opening';
  try {
    const [state, interviews] = await Promise.all([repo.gateState(), repo.list('applications', { where: { status: 'interview' } })]);
    const types = QUICK_TYPES.filter((t) => !t.goal || isUnlocked(t.goal, state));
    const offerReady = !state.offer && interviews.length > 0;
    const body = h('div', { class: 'quicklog' });
    const modal = openModal({ title: 'Quick log', body, onClose: () => { current = null; } });
    current = modal;
    const heading = modal.el.querySelector('.modal-head h2');

    const go = (route) => { modal.close(); location.hash = `#${route}`; };
    const finish = ({ message, undo }) => {
      modal.close();
      toast(message, {
        kind: 'ok',
        actionLabel: undo && 'Undo',
        onAction: undo && (() => undo().then(() => toast('Removed.'), (err) => toast(err.message, { kind: 'error' }))),
      });
    };
    /** Run a small save, reporting a failure as a toast. @returns {Promise<boolean>} */
    const attempt = async (fn) => {
      try { await fn(); return true; } catch (err) { toast(err.message || 'That did not save. Try again.', { kind: 'error' }); return false; }
    };
    const ctx = {
      repo, state, settings: state.settings, today: repo.today(), go, attempt,
      /** One-tap save from a chip. */
      async instant(control, save) {
        if (control.disabled) return;
        control.disabled = true;
        if (!await attempt(async () => finish(await save()))) control.disabled = false;
      },
    };

    function showMenu(focusType) {
      heading.textContent = 'Quick log';
      mount(body, h('div', { class: 'quicklog-menu' },
        offerReady && h('button', { type: 'button', class: 'quicklog-item quicklog-item--offer', on: { click: () => go('offer') } }, icon('offer', 24), 'I got the offer'),
        types.map((t) => h('button', { type: 'button', class: 'quicklog-item', dataset: { type: t.type }, on: { click: () => showForm(t) } }, icon(t.icon, 24), t.label))));
      (body.querySelector(`[data-type="${focusType}"]`) ?? body.querySelector('button')).focus({ preventScroll: true });
    }

    async function showForm(t, direct = false) {
      const spec = await t.build(ctx);
      if (!modal.el.isConnected) return;
      heading.textContent = t.label;
      const back = !direct && button({ label: 'All types', icon: 'left', small: true, onClick: () => { showMenu(t.type); } });
      back?.classList?.add('quicklog-back');
      if (spec.body) {
        mount(body, back, spec.body);
      } else {
        const id = nextId('quicklog');
        const submit = button({ label: spec.submitLabel, kind: 'primary', type: 'submit' });
        submit.classList.add('quicklog-submit');
        const form = h('form', { class: 'form-grid', id }, buildFields(spec.fields), submit);
        form.addEventListener('input', () => spec.onInput?.(form));
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (submit.disabled) return;
          let result;
          if (await submitForm(form, submit, async (data) => { result = await spec.onSubmit(data); })) finish(result);
        });
        mount(body, back, form);
      }
      const target = matchMedia('(pointer: fine)').matches && body.querySelector('form :is(input, select, textarea), .checklist input, .empty button');
      (target || heading).focus({ preventScroll: true });
    }

    const initial = initialType && types.find((t) => t.type === initialType);
    if (initial) await showForm(initial, true);
    else showMenu();
  } catch (err) {
    current?.close?.();
    current = null;
    toast(err.message || 'Quick log did not open. Try again.', { kind: 'error' });
  }
}
