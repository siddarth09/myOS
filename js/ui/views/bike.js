/** Bike: research, shortlist, savings, purchase (CLAUDE.md §7.3). */
import { h } from '../dom.js';
import { badge, button, confirmDialog, emptyState, icon, moduleHeader, panel, renderSealed, stat } from '../components/index.js';
import { isUnlocked } from '../../core/gate.js';
import { formatDay } from '../../util/dates.js';
import { formatMoney, plural } from '../../util/format.js';
import { goalProgress } from '../goal-progress.js';
import { savingsPanel } from '../savings.js';
import { bikeName, deleteBike, openBikeForm, openPurchaseForm } from './bike-forms.js';
import { LONG_DATE, liveView } from './half-shared.js';
import { attempt, viewStyle } from '../live.js';

const TABLES = ['bikes', 'bike_purchase', 'savings_goals', 'savings_contributions', 'goals', 'settings'];

const price = (b) => (b.price === null || b.price === undefined ? 'No price yet' : formatMoney(b.price, b.currency));
const rating = (b) => (b.rating ? h('span', { class: 'bike-rating' }, icon('star', 16), `${b.rating} of 5`) : h('span', { class: 'muted' }, 'Not rated'));

const points = (title, items) => items?.length > 0 && h('div', null, h('h4', null, title), h('ul', { class: 'bike-points' }, items.map((t) => h('li', null, t))));

function bikeCard(repo, bike, { bought }) {
  const name = bikeName(bike);
  const toggle = h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(Boolean(bike.shortlisted)), 'aria-label': `Shortlist ${name}`,
    on: { click: () => attempt(() => repo.save('bikes', { id: bike.id, shortlisted: !bike.shortlisted })) },
  }, icon(bike.shortlisted ? 'check' : 'plus', 18), bike.shortlisted ? 'Shortlisted' : 'Shortlist');
  const remove = async () => {
    if (!await confirmDialog({ title: `Delete ${name}?`, message: 'Its notes, pros and cons go too.', confirmLabel: 'Delete bike', danger: true })) return;
    await attempt(() => deleteBike(repo, bike));
  };
  const web = /^https?:\/\//i.test(bike.link ?? '') ? bike.link : null;
  return h('article', { class: 'bike-card' },
    h('div', { class: 'split' }, h('h3', null, name), bought && badge('Bought', 'ok')),
    h('div', { class: 'bike-facts' }, h('span', { class: 'bike-price' }, price(bike)), bike.type && h('span', { class: 'muted' }, bike.type), rating(bike)),
    (bike.pros?.length > 0 || bike.cons?.length > 0) && h('div', { class: 'bike-proscons' }, points('Pros', bike.pros), points('Cons', bike.cons)),
    bike.test_ride_notes && h('div', null, h('h4', null, 'Test ride'), h('p', { class: 'bike-notes' }, bike.test_ride_notes)),
    h('div', { class: 'bike-card-foot' }, toggle,
      h('span', { class: 'row-actions' },
        web && h('a', { class: 'btn btn--icon', href: web, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Open the page for ${name}` }, icon('external', 20)),
        h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `Edit ${name}`, on: { click: () => openBikeForm(repo, { bike, purchased: bought }) } }, icon('edit', 20)),
        !bought && h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `Delete ${name}`, on: { click: remove } }, icon('trash', 20)))));
}

function comparePanel(list, bikes) {
  const title = 'Compare shortlist';
  if (list.length < 2) {
    return bikes.length > 0 && panel({ title, class: 'col-12 panel--flat' },
      h('p', { class: 'muted' }, list.length ? 'Shortlist one more bike to compare them side by side.' : 'Shortlist at least two bikes to compare them side by side.'));
  }
  const cheapest = new Set(list.map((b) => b.currency)).size === 1 ? Math.min(...list.map((b) => b.price ?? Infinity)) : null;
  return panel({ title, class: 'col-12' }, h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': title },
    h('table', { class: 'table table--sticky bike-table' },
      h('thead', null, h('tr', null, ['Bike', 'Price', 'Type', 'Rating', 'Pros', 'Cons'].map((t) => h('th', { scope: 'col', class: ['Price', 'Rating', 'Pros', 'Cons'].includes(t) && 'num' }, t)))),
      h('tbody', null, list.map((b) => h('tr', null,
        h('th', { scope: 'row' }, bikeName(b)),
        h('td', { class: 'num' }, b.price === null || b.price === undefined ? '–' : formatMoney(b.price, b.currency), cheapest !== null && b.price === cheapest && h('span', { class: 'bike-lowest' }, 'lowest')),
        h('td', null, b.type ?? '–'), h('td', { class: 'num' }, b.rating ? `${b.rating} of 5` : '–'),
        h('td', { class: 'num' }, b.pros?.length ?? 0), h('td', { class: 'num' }, b.cons?.length ?? 0)))))));
}

function buyPanel(repo, { purchase, bikes, shortlist, goal }) {
  if (purchase) {
    const bike = bikes.find((b) => b.id === purchase.bike_id);
    return panel({ title: 'Your bike', class: 'col-7', actions: [{ label: 'Edit purchase', icon: 'edit', onClick: () => openPurchaseForm(repo, { purchase, bikes, goal }) }] },
      stat({ label: purchase.purchased_on ? `Bought ${formatDay(purchase.purchased_on, LONG_DATE)}` : 'Bought', value: bikeName(bike), large: false }),
      h('p', { class: 'muted' }, [formatMoney(purchase.price_paid, bike?.currency), purchase.purchased_at_shop && `at ${purchase.purchased_at_shop}`].filter(Boolean).join(' ')),
      purchase.notes && h('p', { class: 'bike-notes' }, purchase.notes));
  }
  const pick = shortlist.length === 1 ? shortlist[0].id : undefined;
  return panel({ title: 'Buy it', class: 'col-7' },
    h('p', { class: 'muted' }, bikes.length
      ? 'When you have paid for it, record the purchase here. That completes this goal.'
      : 'Add the bike you are buying to your research first, then record the purchase here.'),
    h('div', null, bikes.length
      ? button({ label: 'Record purchase', kind: 'primary', icon: 'bike', onClick: () => openPurchaseForm(repo, { bikes, goal, bikeId: pick }) })
      : button({ label: 'Add bike', icon: 'plus', onClick: () => openBikeForm(repo) })));
}

export async function render(root, { repo, navigate }) {
  const state = await repo.gateState();
  if (!isUnlocked('bike', state)) {
    renderSealed(root, 'bike', { goal: state.goals.find((g) => g.key === 'bike'), navigate });
    return undefined;
  }
  await viewStyle('bike');

  return liveView(root, {
    repo, tables: TABLES,
    async draw({ first }) {
      const [progress, bikes, purchases, goal, savings] = await Promise.all([
        goalProgress(repo, 'bike'), repo.list('bikes'), repo.list('bike_purchase', { orderBy: 'purchased_on', desc: true }),
        repo.first('goals', { key: 'bike' }), savingsPanel(repo, 'bike'),
      ]);
      const [purchase] = purchases;
      const shortlist = bikes.filter((b) => b.shortlisted);
      savings.classList.add('col-5');
      const step = purchase ? 'You bought your first bike.'
        : bikes.length < 3 ? `Research at least 3 bikes. You have ${bikes.length}.`
          : shortlist.length < 2 ? `Shortlist at least 2 of your ${bikes.length} bikes.` : `${plural(shortlist.length, 'bike')} on the shortlist. Save up, ride them, pick one.`;
      const sorted = [...bikes].sort((a, b) => Number(b.shortlisted) - Number(a.shortlisted));
      return [
        moduleHeader({
          title: 'First bike', subtitle: step, ring: { value: progress, animate: first },
          actions: [{ label: 'Add bike', icon: 'plus', kind: purchase ? 'ghost' : 'primary', onClick: () => openBikeForm(repo) }],
        }),
        h('div', { class: 'grid-12' },
          purchase && buyPanel(repo, { purchase, bikes, shortlist, goal }), purchase && savings,
          panel({ title: 'Research', class: 'col-12 panel--flat' }, bikes.length
            ? h('div', { class: 'bike-cards' }, sorted.map((b) => bikeCard(repo, b, { bought: purchase?.bike_id === b.id })))
            : emptyState({ title: 'No bikes yet', body: 'Add the first one you are curious about, with its price and what you like or dislike.', actionLabel: 'Add bike', onAction: () => openBikeForm(repo) })),
          comparePanel(shortlist, bikes),
          !purchase && buyPanel(repo, { bikes, shortlist, goal }), !purchase && savings),
      ];
    },
  });
}
