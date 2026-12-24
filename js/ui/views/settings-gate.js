/** Gate controls: the confirmed offer, revoking it, and manual unlock (CLAUDE.md §5.4, §5.5). */
import { h, mount } from '../dom.js';
import { badge, button, buildFields, confirmDialog, panel, toast } from '../components/index.js';
import { formatDay, today } from '../../util/dates.js';
import { planSummary } from '../training-plans.js';
import { createPlans } from './offer-drop-done.js';

const EVENTS = {
  offer_confirmed: 'Offer confirmed', offer_revoked: 'Offer revoked', manual_unlock_on: 'Manual unlock turned on', manual_unlock_off: 'Manual unlock turned off',
};
const LONG_DAY = { month: 'short', day: 'numeric', year: 'numeric' };

/** @returns {Promise<{ el: HTMLElement, update: () => Promise<void> }>} */
export async function gatePanel(repo, navigate) {
  const summary = h('div', { class: 'stack stack--sm' });
  const log = h('div');
  const [label] = buildFields([{
    name: 'manual_unlock', type: 'checkbox', label: 'Unlock everything without an offer',
    hint: 'Opens every goal and creates your training plans. A "Manual unlock" badge stays in the header while it is on.',
  }]);
  const input = label.control;
  let busy = false;

  async function toggle() {
    const on = input.checked;
    busy = true;
    try {
      const { offer, goals } = await repo.gateState();
      if (!on && !offer) {
        const gated = goals.filter((g) => g.gated_by_offer && g.status !== 'done').length;
        const sure = await confirmDialog({
          title: `Seal ${gated} ${gated === 1 ? 'goal' : 'goals'} again?`, message: 'Everything you logged is kept and comes back when they open.', confirmLabel: 'Seal goals', danger: true,
        });
        if (!sure) { input.checked = true; return; }
      }
      await repo.setManualUnlock(on);
      if (!on) { toast(offer ? 'Manual unlock is off. Your offer keeps the goals open.' : 'Goals are sealed again.', { kind: 'ok' }); return; }
      const plans = await planSummary(repo);
      if (plans.halfExists && plans.ebcExists) { toast('Goals are open. Your training plans are where you left them.', { kind: 'ok' }); return; }
      await makePlans();
    } catch (err) {
      input.checked = !on;
      toast(err.message || 'The gate did not change. Try again.', { kind: 'error' });
    } finally {
      busy = false;
      await update();
    }
  }
  async function makePlans() {
    const { error } = await createPlans(repo, repo.today());
    if (error) toast(`Goals are open, but training plans were not created: ${error}`, { kind: 'error', actionLabel: 'Try again', onAction: makePlans });
    else toast('Goals are open and training plans start today.', { kind: 'ok' });
  }
  input.addEventListener('change', toggle);

  async function revoke(offer) {
    const word = offer.company?.trim() || 'rescinded';
    const { settings } = await repo.gateState();
    const sure = await confirmDialog({
      title: 'Offer was rescinded',
      message: settings?.manual_unlock ? 'The offer is marked as revoked. Your goals stay open because manual unlock is on.' : 'Your gated goals are sealed again. Runs, savings, plans and every other log are kept.',
      confirmLabel: 'Revoke offer', danger: true, requireText: word,
    });
    if (!sure) return;
    try {
      await repo.revokeOffer(offer.id);
      toast(settings?.manual_unlock ? 'Offer revoked.' : 'Offer revoked. Your goals are sealed and your logs are safe.', { kind: 'ok' });
      await update();
    } catch (err) {
      toast(err.message || 'The offer was not revoked. Try again.', { kind: 'error' });
    }
  }

  async function update() {
    const [{ open, offer, settings, goals }, events] = await Promise.all([repo.gateState(), repo.list('gate_events', { orderBy: 'created_at', desc: true, limit: 5 })]);
    if (!busy) input.checked = Boolean(settings?.manual_unlock);
    const gated = goals.filter((g) => g.gated_by_offer).length;
    const state = open ? `${gated} gated goals are open.` : `${gated} goals are sealed until you confirm an offer.`;
    mount(summary,
      h('p', { class: 'cluster' }, badge(open ? 'Open' : 'Sealed', open ? 'ok' : undefined), h('span', null, state)),
      offer && h('p', { class: 'muted' }, `Offer: ${[offer.role, offer.company].filter(Boolean).join(' at ')}${offer.start_date ? `, starting ${formatDay(offer.start_date, LONG_DAY)}` : ''}.`),
      h('div', { class: 'btn-row' }, offer
        ? [button({ label: 'View offer', onClick: () => { navigate('offer'); } }), button({ label: 'Offer was rescinded', kind: 'danger', onClick: () => revoke(offer) })]
        : button({ label: 'Drop offer letter', kind: 'violet', icon: 'offer', onClick: () => { navigate('offer'); } })));
    mount(log, events.length > 0 && h('details', { class: 'small', open: log.querySelector('details')?.open }, h('summary', null, 'Recent gate changes'),
      h('ul', { class: 'gate-log' }, events.map((e) => h('li', null, h('span', null, EVENTS[e.event] ?? e.event),
        h('span', { class: 'muted' }, formatDay(today(settings?.timezone, new Date(e.created_at)), LONG_DAY)))))));
  }
  await update();
  return { el: panel({ title: 'Offer gate' }, summary, label, log), update };
}
