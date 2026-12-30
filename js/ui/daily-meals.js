/** Meals eaten every day, one tap to log, on Today and Diet. A quick meal joins by ticking "Every day". */
import { h } from './dom.js';
import { panel, toast } from './components/index.js';
import { checkFood } from '../core/diet-guard.js';
import { formatNumber } from '../util/format.js';
import { slotLabel } from './meal-slots.js';
import { attempt } from './live.js';

export const DAILY_TAG = 'daily';
export const isDaily = (m) => (m.tags ?? []).includes(DAILY_TAG) && checkFood({ name: m.name, ingredients: m.ingredients ?? [] }).ok;

/**
 * @param {{ repo: object, quick: object[], meals: object[], day: string }} o meals: at least that day's meals
 * @returns {HTMLElement|false} false when no quick meal is marked every day
 */
export function dailyMeals({ repo, quick, meals, day }) {
  const daily = quick.filter(isDaily);
  if (!daily.length) return false;
  const numbers = (m) => [m.protein_g > 0 && `${formatNumber(m.protein_g)} g`, m.kcal > 0 && `${formatNumber(m.kcal)} kcal`].filter(Boolean).join(' · ');
  const tile = (m) => {
    const logged = meals.find((x) => x.date === day && x.quick_meal_id === m.id);
    const slot = m.slot || 'breakfast';
    const log = () => attempt(async () => {
      const row = await repo.save('meals', { date: day, slot, description: m.name, protein_g: m.protein_g, kcal: m.kcal, quick_meal_id: m.id });
      toast(`${m.name} logged for ${slotLabel(slot).toLowerCase()}.`, { kind: 'ok', actionLabel: 'Undo', onAction: () => attempt(() => repo.remove('meals', row.id)) });
    });
    const unlog = () => attempt(async () => {
      await repo.remove('meals', logged.id);
      toast(`${m.name} taken off ${slotLabel(logged.slot).toLowerCase()}.`, { kind: 'ok' });
    });
    return h('button', {
      type: 'button', class: ['daily-meal', logged && 'daily-meal--done'], 'aria-pressed': logged ? 'true' : 'false',
      'aria-label': logged ? `${m.name} is logged. Tap to take it off.` : `Log ${m.name} for ${slotLabel(slot).toLowerCase()}`,
      on: { click: logged ? unlog : log },
    },
    h('span', { class: 'daily-meal-name' }, logged ? `${m.name} logged` : `Log ${m.name}`),
    h('span', { class: 'daily-meal-meta' }, logged ? `${slotLabel(logged.slot)} · tap to undo` : numbers(m)));
  };
  return panel({ title: 'Every day', class: 'panel--daily' }, h('div', { class: 'daily-meals' }, daily.map(tile)));
}
