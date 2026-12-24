/** Bike and purchase forms. */
import { formModal, toast } from '../components/index.js';
import { formatMoney } from '../../util/format.js';
import { attempt } from './half-shared.js';

export const bikeName = (b) => [b?.brand, b?.model].filter(Boolean).join(' ') || 'Bike';
const lines = (text) => (text ?? '').split('\n').map((s) => s.trim()).filter(Boolean);

function currencyOf(text) {
  const currency = (text ?? '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Currency needs three letters, such as USD.');
  return currency;
}

export async function deleteBike(repo, bike) {
  await repo.remove('bikes', bike.id);
  toast(`${bikeName(bike)} deleted.`, { actionLabel: 'Undo', onAction: () => attempt(() => repo.save('bikes', { id: bike.id, deleted_at: null })) });
}

/** @param {{ bike?: object, purchased?: boolean }} o purchased: this bike was bought, so it cannot be deleted from here */
export function openBikeForm(repo, { bike, purchased } = {}) {
  formModal({
    title: bike ? `Edit ${bikeName(bike)}` : 'Add a bike',
    submitLabel: bike ? 'Save bike' : 'Add bike',
    wide: true,
    values: bike ? { ...bike, pros: (bike.pros ?? []).join('\n'), cons: (bike.cons ?? []).join('\n') } : { currency: 'USD' },
    fields: [
      { label: 'Brand', name: 'brand', maxlength: 80 },
      { label: 'Model', name: 'model', required: true, maxlength: 120 },
      { label: 'Type', name: 'type', maxlength: 60, placeholder: 'Road, hybrid, gravel' },
      { label: 'Rating', name: 'rating', type: 'select', options: [{ value: '', label: 'Not rated' }, ...[5, 4, 3, 2, 1].map((n) => ({ value: n, label: `${n} of 5` }))] },
      { label: 'Price', name: 'price', type: 'number', min: 0, step: 0.01 },
      { label: 'Currency', name: 'currency', required: true, maxlength: 3, hint: 'Three letters, such as USD' },
      { label: 'Pros', name: 'pros', type: 'textarea', rows: 3, hint: 'One per line' },
      { label: 'Cons', name: 'cons', type: 'textarea', rows: 3, hint: 'One per line' },
      { label: 'Test ride notes', name: 'test_ride_notes', type: 'textarea', rows: 2, maxlength: 4000 },
      { label: 'Link', name: 'link', type: 'url', wide: true, placeholder: 'https://' },
      { label: 'On my shortlist', name: 'shortlisted', type: 'checkbox', wide: true },
    ],
    onSubmit: (data) => repo.save('bikes', {
      ...(bike && { id: bike.id }), ...data, currency: currencyOf(data.currency), rating: data.rating ? Number(data.rating) : null, pros: lines(data.pros), cons: lines(data.cons),
    }),
    onDelete: bike && !purchased ? () => deleteBike(repo, bike) : undefined,
    deleteLabel: 'Delete bike',
  });
}

/** Record or edit the purchase. Recording it completes the goal; deleting it reopens the goal. */
export function openPurchaseForm(repo, { purchase, bikes, goal, bikeId }) {
  const start = bikes.find((b) => b.id === (purchase?.bike_id ?? bikeId)) ?? (bikes.length === 1 ? bikes[0] : null);
  const modal = formModal({
    title: purchase ? 'Edit purchase' : 'Record purchase',
    submitLabel: purchase ? 'Save purchase' : 'Record purchase',
    values: purchase ?? { bike_id: start?.id, purchased_on: repo.today(), price_paid: start?.price },
    fields: [
      { label: 'Bike', name: 'bike_id', type: 'select', required: true, wide: true, options: [{ value: '', label: 'Choose a bike' }, ...bikes.map((b) => ({ value: b.id, label: bikeName(b) }))] },
      { label: 'Bought on', name: 'purchased_on', type: 'date', required: true, max: repo.today() },
      { label: 'Price paid', name: 'price_paid', type: 'number', min: 0, step: 0.01, required: true, suffix: start?.currency ?? 'USD' },
      { label: 'Shop', name: 'purchased_at_shop', maxlength: 120, wide: true },
      { label: 'Notes', name: 'notes', type: 'textarea', rows: 2, maxlength: 2000, placeholder: 'Serial number, warranty, free service dates' },
    ],
    onSubmit: async (data) => {
      await repo.save('bike_purchase', { ...(purchase && { id: purchase.id }), ...data });
      if (purchase) return;
      if (goal) await repo.save('goals', { id: goal.id, status: 'done' });
      const bike = bikes.find((b) => b.id === data.bike_id);
      toast(`${bikeName(bike)} bought for ${formatMoney(data.price_paid, bike?.currency)}. Bike goal complete.`, { kind: 'ok' });
    },
    onDelete: purchase && (async () => {
      await repo.remove('bike_purchase', purchase.id);
      if (goal?.status === 'done') await repo.save('goals', { id: goal.id, status: 'active' });
      toast('Purchase deleted. The bike goal is open again.');
    }),
    deleteLabel: 'Delete purchase',
    deleteMessage: 'This reopens the bike goal. The bike stays in your research.',
  });
  const { bike_id: select, price_paid: price } = modal.form.elements;
  let typed = Boolean(purchase);
  price.addEventListener('input', () => { typed = true; });
  select.addEventListener('change', () => {
    const bike = bikes.find((b) => b.id === select.value);
    price.parentElement.querySelector('.input-suffix').textContent = bike?.currency ?? 'USD';
    if (!typed) price.value = bike?.price ?? '';
  });
}
