/** Fills in protein and calories while a meal is being typed. The numbers stay editable, and typed ones are never replaced. */
import { h, mount } from './dom.js';
import { estimateMeal, knownMeal } from '../core/food.js';
import { formatNumber } from '../util/format.js';

const FIELDS = ['protein_g', 'kcal'];
const has = (v) => v !== null && v !== undefined;

/** Earlier meals and quick meals, newest first, whose numbers win over an estimate. */
export async function knownMeals(repo) {
  const [meals, quick] = await Promise.all([repo.list('meals', { orderBy: 'date', desc: true }), repo.list('quick_meals')]);
  return [...meals.map((m) => ({ ...m, text: m.description })), ...quick.map((m) => ({ ...m, text: m.name }))];
}

/**
 * Numbers for a meal, or null when nothing in it is known.
 * @returns {{ protein_g: number, kcal: number, note: string, complete: boolean } | null}
 */
export function mealNumbers(text, known) {
  const before = knownMeal(text, known);
  if (before) return { protein_g: before.protein_g, kcal: before.kcal, note: 'Same numbers as the last time you logged this.', complete: true };
  const { items, kcal, protein, unknown } = estimateMeal(text);
  const missed = unknown.length ? `Not counted: ${unknown.join(', ')}.` : '';
  if (!items.length) return missed ? { note: `${missed} Add the numbers yourself, or try a simpler name.`, complete: false } : null;
  const parts = items.map((i) => `${i.label} ${formatNumber(Math.round(i.grams))} g`).join(', ');
  return { protein_g: protein, kcal, note: `Estimated from ${parts}. ${missed || 'Add amounts, like "2 eggs" or "200 g rice", for a closer number.'}`, complete: !missed };
}

/**
 * A number typed by hand that is far from what the food list says, so a slip like 100 for 1,000 gets caught.
 * @returns {string} empty when the typed numbers look right
 */
export function offNote(form) {
  // Always the food list, never an earlier entry, which may hold the very slip being fixed.
  const { items, kcal, protein, unknown } = estimateMeal(form.elements.description.value);
  const numbers = { kcal, protein_g: protein, complete: items.length > 0 && !unknown.length };
  if (!numbers.complete || !(numbers.kcal > 0)) return '';
  const typed = Number(form.elements.kcal.value);
  if (form.elements.kcal.value === '' || String(numbers.kcal) === form.elements.kcal.value || !(typed >= 0)) return '';
  const ratio = typed / numbers.kcal;
  if (ratio > 0.6 && ratio < 1.6) return '';
  return `Check the energy: you typed ${formatNumber(typed)} kcal, but this looks like about ${formatNumber(numbers.kcal)} kcal and ${formatNumber(numbers.protein_g)} g protein. Clear the box to use the estimate.`;
}

/**
 * @param {object} repo
 * @returns {{ node: HTMLElement, on: object, start: (form: HTMLFormElement) => void }} node goes under the description field, on goes on it
 */
export function mealEstimator(repo) {
  const node = h('p', { class: 'field-hint span-2 meal-estimate', role: 'status' });
  const filled = {};
  let known = [];
  const update = (form) => {
    const numbers = mealNumbers(form.elements.description.value, known);
    let used = false;
    for (const name of FIELDS) {
      const input = form.elements[name];
      if (input.value !== '' && input.value !== filled[name]) continue; // Sid's own number
      filled[name] = has(numbers?.[name]) ? String(numbers[name]) : '';
      input.value = filled[name];
      used = true;
    }
    mount(node, offNote(form) || (used && numbers ? numbers.note : ''));
  };
  const ready = knownMeals(repo).then((rows) => { known = rows; }, () => {});
  return {
    node,
    on: { input: (e) => update(e.target.form) },
    start: (form) => {
      form.elements.kcal?.addEventListener('input', () => update(form));
      ready.then(() => { if (form.elements.description.value) update(form); });
    },
  };
}
