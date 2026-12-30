/** Dialogs for meals, water and the quick-add list. */
import { h, mount } from '../dom.js';
import { button, dataRow, emptyState, formModal, openModal, toast } from '../components/index.js';
import { formatNumber } from '../../util/format.js';
import { attempt } from '../live.js';
import { mealEstimator } from '../meal-estimate.js';
import { slotLabel, slotNow, slotOptions } from '../meal-slots.js';

/** Log or edit a meal. Whatever was eaten can be logged; only quick meals are checked against the diet. */
export function openMeal(repo, { meal, date, slot } = {}) {
  const estimate = mealEstimator(repo);
  const modal = formModal({
    title: meal ? 'Edit meal' : 'Log meal',
    submitLabel: meal ? 'Save changes' : 'Log meal',
    values: meal ?? { date, slot },
    fields: [
      { label: 'What did you eat?', name: 'description', required: true, maxlength: 200, wide: true, placeholder: '2 eggs, 2 slices of toast, 1 banana', on: estimate.on },
      estimate.node,
      { label: 'Meal', name: 'slot', type: 'select', required: true, options: slotOptions },
      { label: 'Date', name: 'date', type: 'date', required: true, max: repo.today() },
      { label: 'Protein', name: 'protein_g', type: 'number', min: 0, suffix: 'g' },
      { label: 'Energy', name: 'kcal', type: 'number', min: 0, suffix: 'kcal' },
    ],
    onSubmit: (data) => repo.save('meals', { ...(meal && { id: meal.id }), ...data }),
    onDelete: meal && (() => repo.remove('meals', meal.id)),
    deleteLabel: 'Delete meal',
  });
  estimate.start(modal.form);
  return modal;
}

/** Add an amount of water that has no chip, or correct one. */
export function openWater(repo, { row, date } = {}) {
  return formModal({
    title: row ? 'Edit water' : 'Log water',
    submitLabel: row ? 'Save changes' : 'Log water',
    values: row ?? { date },
    fields: [
      { label: 'Amount', name: 'ml', type: 'number', min: 1, max: 10000, step: 1, inputmode: 'numeric', required: true, suffix: 'ml' },
      { label: 'Date', name: 'date', type: 'date', required: true, max: repo.today() },
    ],
    onSubmit: (data) => repo.save('water_logs', { ...(row && { id: row.id }), ...data }),
    onDelete: row && (() => repo.remove('water_logs', row.id)),
    deleteLabel: 'Delete entry',
  });
}

/** A day's water entries, to fix a double tap. */
export function openWaterLog(repo, date) {
  const body = h('div');
  const draw = async () => {
    const rows = await repo.list('water_logs', { from: date, to: date });
    mount(body, rows.length
      ? h('div', { class: 'rows' }, rows.map((row) => dataRow({
        title: `${formatNumber(row.ml)} ml`, onEdit: () => openWater(repo, { row }), onDelete: () => attempt(() => repo.remove('water_logs', row.id)),
      })))
      : emptyState({ title: 'No water logged', body: 'Close this and tap an amount.' }));
  };
  attempt(draw);
  const stop = repo.subscribe(['water_logs'], () => { attempt(draw); });
  openModal({ title: 'Water entries', body, onClose: stop });
}

/** Comma-separated text to a clean list. */
const toList = (text) => (text ?? '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);

/** Add or edit a quick meal. repo.save refuses food outside the diet, and the form shows why. */
export function openQuickMeal(repo, meal) {
  return formModal({
    title: meal ? `Edit ${meal.name}` : 'New quick meal',
    submitLabel: 'Save quick meal',
    values: meal ? { ...meal, ingredients: (meal.ingredients ?? []).join(', '), daily: (meal.tags ?? []).includes('daily') } : { slot: slotNow() },
    fields: [
      { label: 'Name', name: 'name', required: true, maxlength: 80, wide: true, placeholder: 'Paneer wrap' },
      { label: 'Usual meal', name: 'slot', type: 'select', required: true, options: slotOptions },
      { label: 'Protein', name: 'protein_g', type: 'number', min: 0, suffix: 'g' },
      { label: 'Energy', name: 'kcal', type: 'number', min: 0, suffix: 'kcal' },
      { label: 'Ingredients', name: 'ingredients', type: 'textarea', rows: 2, hint: 'Separate with commas. Eggs, dairy, plants and seafood only.' },
      { label: 'Every day: a one-tap button on Today and Diet', name: 'daily', type: 'checkbox', wide: true },
    ],
    onSubmit: async (data) => {
      const { daily, ...rest } = data;
      const tags = [...new Set([...(meal?.tags ?? []).filter((t) => t !== 'daily'), ...(daily ? ['daily'] : [])])];
      await repo.save('quick_meals', { ...(meal && { id: meal.id }), ...rest, tags, ingredients: toList(data.ingredients) });
      toast(`${data.name} is ready to quick add.`, { kind: 'ok' });
    },
    onDelete: meal && (() => repo.remove('quick_meals', meal.id)),
    deleteLabel: 'Delete quick meal',
    deleteMessage: 'Meals you logged with it stay in your history.',
  });
}

/** The whole quick-add list. */
export function openQuickMeals(repo) {
  const body = h('div', { class: 'stack' });
  const draw = async () => {
    const meals = await repo.list('quick_meals', { orderBy: 'name' });
    mount(body, meals.length
      ? h('div', { class: 'rows' }, meals.map((m) => dataRow({
        title: m.name, meta: [slotLabel(m.slot), m.kcal && `${formatNumber(m.kcal)} kcal`].filter(Boolean).join(', '),
        value: m.protein_g === null || m.protein_g === undefined ? null : `${formatNumber(m.protein_g)} g`, onEdit: () => openQuickMeal(repo, m),
      })))
      : emptyState({ title: 'No quick meals', body: 'Add the things you eat often, so logging them takes one tap.' }));
  };
  attempt(draw);
  const stop = repo.subscribe(['quick_meals'], () => { attempt(draw); });
  openModal({ title: 'Quick meals', body, onClose: stop, actions: [button({ label: 'Add quick meal', icon: 'plus', kind: 'primary', onClick: () => { openQuickMeal(repo); } })] });
}
