/** Diet: a day's meals and water against the targets, with one-tap adds (CLAUDE.md §7.9). */
import { h } from '../dom.js';
import { barChart, button, emptyState, icon, moduleHeader, panel, progressBar, renderSealed, segmented, toast } from '../components/index.js';
import { checkFood } from '../../core/diet-guard.js';
import { isUnlocked } from '../../core/gate.js';
import { addDays, formatDay, isValidIso, rangeDays } from '../../util/dates.js';
import { formatNumber, plural } from '../../util/format.js';
import { goalProgress } from '../goal-progress.js';
import { dayName } from './habits-kit.js';
import { openMeal, openQuickMeals, openWater, openWaterLog } from './diet-forms.js';
import { knownMeals, mealNumbers } from '../meal-estimate.js';
import { SLOTS, slotLabel, slotNow } from '../meal-slots.js';
import { attempt, live } from '../live.js';
import { dailyMeals, isDaily } from '../daily-meals.js';

const TABLES = ['meals', 'water_logs', 'quick_meals', 'settings', 'goals', 'offers', 'transactions', 'habits', 'habit_checks'];
const WATER_STEPS = [250, 500, 750];

const total = (rows, column) => rows.reduce((sum, r) => sum + (Number(r[column]) || 0), 0);
const liters = (ml) => formatNumber(ml / 1000, 2);

/** @param {HTMLElement} root @param {{params: {date?: string}, repo: object, navigate: Function}} ctx */
export async function render(root, { params, repo, navigate }) {
  const state = await repo.gateState();
  if (!isUnlocked('life_admin', state)) {
    renderSealed(root, 'life_admin', { goal: state.goals.find((g) => g.key === 'life_admin'), navigate });
    return undefined;
  }
  // day null follows the calendar, so an open page moves on at midnight.
  const ui = { day: isValidIso(params.date) && params.date < repo.today() ? params.date : null, slot: slotNow(), more: matchMedia('(min-width: 900px)').matches };
  const view = await live(root, repo, { tables: TABLES, styles: ['diet'], load, draw });
  return view.stop;

  async function load() {
    const today = repo.today();
    const day = ui.day ?? today;
    const [week, water, quick, settings, progress] = await Promise.all([
      repo.list('meals', { from: addDays(day, -6), to: day }), repo.list('water_logs', { from: day, to: day }),
      repo.list('quick_meals', { orderBy: 'name' }), repo.settings(), goalProgress(repo, 'life_admin')]);
    return { today, day, week, water, quick, progress, proteinTarget: Number(settings?.protein_target_g) || 0, waterTarget: Number(settings?.water_target_ml) || 0 };
  }

  function setDay(iso) {
    const today = repo.today();
    if (!isValidIso(iso) || iso > today) return;
    ui.day = iso === today ? null : iso;
    view.reload();
  }

  function draw(data) {
    const { day, today, week, water, progress } = data;
    const meals = week.filter((m) => m.date === day);
    return [
      moduleHeader({
        title: 'Diet', ring: { value: progress, label: 'Life admin progress' },
        subtitle: 'Eggs, dairy, plants and seafood. Log what you eat and close in on protein and water.',
        actions: [{ label: 'Log meal', icon: 'plus', onClick: () => { openMeal(repo, { date: day, slot: ui.slot }); } }],
      }),
      dayNav(day, today),
      h('div', { class: 'grid-12' },
        h('div', { class: 'col-7 stack stack--lg' }, dailyMeals({ repo, quick: data.quick, meals, day }), targets(data, meals), quickAdd(data)),
        h('div', { class: 'col-5 stack stack--lg' }, mealList(meals, day), weekPanel(data))),
    ];

    function dayNav() {
      const step = (name, label, iso, disabled) => h('button', { type: 'button', class: 'btn btn--ghost btn--icon', 'aria-label': label, disabled, on: { click: () => setDay(iso) } }, icon(name));
      return h('nav', { class: 'day-nav', 'aria-label': 'Day' }, step('left', 'Previous day', addDays(day, -1)),
        h('h2', null, dayName(day, today)), step('right', 'Next day', addDays(day, 1), day >= today),
        h('input', { type: 'date', class: 'input day-nav-date', value: day, max: today, 'aria-label': 'Go to a day', on: { change: (e) => setDay(e.target.value) } }),
        day !== today && button({ label: 'Today', small: true, onClick: () => { setDay(today); } }));
    }
  }

  /** Protein leads: it is the number that decides what to eat next. */
  function targets({ proteinTarget, waterTarget, water, day }, meals) {
    const protein = total(meals, 'protein_g');
    const kcal = total(meals, 'kcal');
    const ml = total(water, 'ml');
    const left = proteinTarget - protein;
    const addWater = (amount) => attempt(async () => {
      const row = await repo.save('water_logs', { date: day, ml: amount });
      toast(`${formatNumber(amount)} ml added.`, { kind: 'ok', actionLabel: 'Undo', onAction: () => attempt(() => repo.remove('water_logs', row.id)) });
    });
    return panel({},
      h('div', { class: 'intake' },
        h('div', { class: 'intake-head' }, h('h2', null, 'Protein'),
          h('p', { class: 'intake-value' }, formatNumber(protein), h('span', null, proteinTarget ? ` of ${formatNumber(proteinTarget)} g` : ' g'))),
        proteinTarget > 0 && progressBar({ value: protein, max: proteinTarget, color: left <= 0 ? 'ok' : 'cyan', label: 'Protein', valueText: `${formatNumber(protein)} of ${formatNumber(proteinTarget)} g` }),
        h('p', { class: 'muted small' }, !proteinTarget ? 'Set a protein target in Settings.' : left <= 0 ? 'Target reached.' : `${formatNumber(left)} g to go.`, kcal > 0 && ` ${formatNumber(kcal)} kcal so far.`)),
      h('div', { class: 'intake intake--water' },
        h('div', { class: 'intake-head' }, h('h2', null, 'Water'),
          h('p', { class: 'intake-value' }, liters(ml), h('span', null, waterTarget ? ` of ${liters(waterTarget)} L` : ' L'))),
        waterTarget > 0 && progressBar({ value: ml, max: waterTarget, color: ml >= waterTarget ? 'ok' : 'cyan', label: 'Water', valueText: `${liters(ml)} of ${liters(waterTarget)} liters` }),
        h('div', { class: 'cluster' }, WATER_STEPS.map((n) => h('button', { type: 'button', class: 'chip', 'aria-label': `Add ${n} ml of water`, on: { click: () => addWater(n) } }, icon('plus', 16), `${n} ml`)),
          h('button', { type: 'button', class: 'chip', on: { click: () => openWater(repo, { date: day }) } }, 'Other amount'),
          water.length > 0 && h('button', { type: 'button', class: 'chip chip--quiet', on: { click: () => openWaterLog(repo, day) } }, plural(water.length, 'entry', 'entries')))));
  }

  /** Every chip passes the diet guard first, whatever the stored list says. */
  function quickAdd({ quick, day }) {
    const allowed = quick.filter((m) => !isDaily(m) && checkFood({ name: m.name, ingredients: m.ingredients }).ok);
    const usual = allowed.filter((m) => m.slot === ui.slot);
    const others = allowed.filter((m) => m.slot !== ui.slot);
    const log = (m) => attempt(async () => {
      const row = await repo.save('meals', { date: day, slot: ui.slot, description: m.name, protein_g: m.protein_g, kcal: m.kcal, quick_meal_id: m.id });
      toast(`${m.name} logged for ${slotLabel(ui.slot).toLowerCase()}.`, { kind: 'ok', actionLabel: 'Undo', onAction: () => attempt(() => repo.remove('meals', row.id)) });
    });
    const chip = (m) => h('button', { type: 'button', class: 'chip', dataset: { focus: `quick-${m.id}` }, 'aria-label': `Log ${m.name}${m.protein_g ? `, ${formatNumber(m.protein_g)} grams of protein` : ''}`, on: { click: () => log(m) } },
      m.name, m.protein_g > 0 && h('span', { class: 'chip-meta' }, `${formatNumber(m.protein_g)} g`));
    return panel({ title: 'Quick add', actions: [{ label: 'Manage quick meals', onClick: () => { openQuickMeals(repo); } }] },
      allowed.length ? [
        segmented({ label: 'Log it as', value: ui.slot, name: 'diet-slot', options: SLOTS.map(([value, label]) => ({ value, label })), onChange: (v) => { ui.slot = v; view.redraw(); } }),
        usual.length > 0 && h('div', { class: 'cluster' }, usual.map(chip)),
        others.length > 0 && (ui.more || !usual.length
          ? h('div', { class: 'stack stack--sm' }, usual.length > 0 && h('p', { class: 'muted small' }, 'From other meals'), h('div', { class: 'cluster' }, others.map(chip)))
          : h('div', null, button({ label: `Show ${plural(others.length, 'other meal')}`, small: true, onClick: () => { ui.more = true; view.redraw(); } }))),
      ] : emptyState({ title: 'No quick meals', body: 'Add the things you eat often, so logging them takes one tap.', actionLabel: 'Add quick meals', onAction: () => openQuickMeals(repo) }));
  }

  /** Meals saved without calories, that day. Only blanks are filled. */
  function fillIn(rows) { return attempt(async () => {
    const known = await knownMeals(repo);
    const partly = [];
    let done = 0;
    for (const m of rows) {
      const numbers = mealNumbers(m.description, known);
      if (numbers?.kcal === undefined) { partly.push(m.description); continue; }
      await repo.save('meals', { id: m.id, kcal: m.kcal ?? numbers.kcal, protein_g: m.protein_g ?? numbers.protein_g });
      done += 1;
      if (!numbers.complete) partly.push(m.description);
    }
    toast([done && `${plural(done, 'meal')} estimated.`, partly.length && `Check ${partly.join(', ')}: some of it is not in the food list.`].filter(Boolean).join(' '), { kind: partly.length ? 'warn' : 'ok' });
  }); }

  function mealList(meals, day) {
    const blank = meals.filter((m) => (m.kcal ?? null) === null);
    return panel({ title: 'Meals', actions: blank.length ? [{ label: `Estimate ${plural(blank.length, 'meal')}`, onClick: () => fillIn(blank) }] : undefined }, meals.length === 0
      ? emptyState({ body: 'Nothing logged for this day. Tap a quick add, or log a meal in your own words.', actionLabel: 'Log meal', onAction: () => openMeal(repo, { date: day, slot: ui.slot }) })
      : h('div', { class: 'meal-slots' }, SLOTS.map(([slot, label]) => {
        const rows = meals.filter((m) => m.slot === slot);
        const protein = total(rows, 'protein_g');
        return h('section', { class: 'meal-slot' },
          h('div', { class: 'split' }, h('h3', null, label), h('div', { class: 'cluster' }, protein > 0 && h('span', { class: 'muted small num' }, `${formatNumber(protein)} g`),
            h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `Log ${label.toLowerCase()}`, on: { click: () => openMeal(repo, { date: day, slot }) } }, icon('plus', 20)))),
          rows.length > 0 && h('ul', null, rows.map((m) => h('li', null, h('button', { type: 'button', class: 'meal', 'aria-label': `Edit ${m.description}`, on: { click: () => openMeal(repo, { meal: m }) } },
            h('span', { class: 'row-main' }, m.description), h('span', { class: 'muted small num' }, [m.protein_g > 0 && `${formatNumber(m.protein_g)} g`, m.kcal > 0 && `${formatNumber(m.kcal)} kcal`].filter(Boolean).join(', ')), icon('right', 16))))));
      })));
  }

  function weekPanel({ week, day, proteinTarget }) {
    const days = rangeDays(addDays(day, -6), day);
    const grams = days.map((iso) => { const rows = week.filter((m) => m.date === iso); return rows.length ? total(rows, 'protein_g') : null; });
    const hit = grams.filter((g) => g !== null && g >= proteinTarget).length;
    return panel({ title: 'Protein, seven days', class: 'panel--flat' },
      grams.some((g) => g !== null)
        ? [proteinTarget > 0 && h('p', { class: 'muted small' }, `Target reached on ${plural(hit, 'day')}.`), barChart({
          label: 'Protein by day', unit: 'g', height: 180, labels: days.map((iso) => formatDay(iso, { weekday: 'short' })),
          series: [{ name: 'Protein', values: grams, color: 'cyan' }], target: proteinTarget > 0 ? { value: proteinTarget, label: 'Target' } : undefined,
        })]
        : h('p', { class: 'muted' }, 'Seven days of protein show here once you log a meal.'));
  }
}
