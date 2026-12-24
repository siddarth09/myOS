/**
 * What each quick-log entry asks for and saves.
 * build(ctx) returns { fields | body, submitLabel, onSubmit(data) → { message, undo? } }.
 * ctx = { repo, today, settings, state, done(message, undo) }
 */
import { h, field } from '../dom.js';
import { checkFood } from '../../core/diet-guard.js';
import { isHabitScheduled } from '../../core/streaks.js';
import { addDays, formatDay } from '../../util/dates.js';
import { formatDistance, formatDuration, formatMoney, formatNumber, formatPace, kmToMi, miToKm, parseDuration } from '../../util/format.js';
import { emptyState } from './panel.js';
import { FOLLOW_UP_DAYS, findOrCreateCompany } from '../applications.js';
import { settleRaceGoal } from '../training-plans.js';

const options = (pairs) => pairs.map(([value, label]) => ({ value, label }));
const NONE = { value: '', label: 'Not rated' };
const dateField = (ctx) => ({ label: 'Date', name: 'date', type: 'date', value: ctx.today, max: ctx.today, required: true });
const undoRow = (repo, table, row) => () => repo.remove(table, row.id);

async function buildRun(ctx) {
  const { repo, settings, today } = ctx;
  const units = settings?.units ?? 'km';
  const sessions = (await repo.list('run_plan_sessions', { from: addDays(today, -6), to: today, orderBy: 'date', desc: true }))
    .filter((s) => !s.completed_run_id && !['rest', 'cross'].includes(s.kind));
  const planned = sessions.find((s) => s.date === today);
  const toUnits = (km) => Number((units === 'mi' ? kmToMi(km) : km).toFixed(1));
  const live = h('p', { class: 'quicklog-live', 'aria-live': 'polite' }, 'Pace appears once distance and time are in.');
  return {
    submitLabel: 'Log run',
    fields: [
      { label: 'Distance', name: 'distance', type: 'number', min: 0.1, step: 0.01, required: true, suffix: units, value: planned?.target_km ? toUnits(planned.target_km) : undefined },
      { label: 'Time', name: 'time', required: true, placeholder: '32:30', inputmode: 'text', hint: 'mm:ss or h:mm:ss' },
      live,
      { ...dateField(ctx) },
      { label: 'Effort', name: 'effort', type: 'select', options: [NONE, ...Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: `${i + 1}${{ 1: ' (very easy)', 5: ' (steady)', 10: ' (all out)' }[i + 1] ?? ''}` }))] },
      sessions.length > 0 && {
        label: 'Planned session', name: 'plan_session_id', type: 'select', wide: true, value: planned?.id ?? '',
        options: [{ value: '', label: 'Not part of the plan' }, ...sessions.map((s) => ({ value: s.id, label: `${s.date === today ? 'Today' : s.date}: ${s.kind}${s.target_km ? `, ${formatDistance(s.target_km, units)}` : ''}` }))],
      },
      { label: 'Notes', name: 'notes', type: 'textarea', rows: 2 },
    ],
    onInput(form) {
      const km = Number(form.elements.distance.value) * (units === 'mi' ? miToKm(1) : 1);
      const seconds = parseDuration(form.elements.time.value.trim());
      live.textContent = km > 0 && seconds ? `Pace: ${formatPace(seconds / km, units)}` : 'Pace appears once distance and time are in.';
    },
    async onSubmit(data) {
      const duration = parseDuration(data.time);
      if (!duration) throw new Error('Enter the time as mm:ss or h:mm:ss, for example 32:30.');
      const km = Number((units === 'mi' ? miToKm(data.distance) : data.distance).toFixed(3));
      const session = sessions.find((s) => s.id === data.plan_session_id);
      const run = await repo.save('runs', {
        date: data.date, distance_km: km, duration_s: duration, effort: data.effort ? Number(data.effort) : null,
        kind: session?.kind ?? 'easy', notes: data.notes, plan_session_id: session?.id ?? null,
      });
      if (session) await repo.save('run_plan_sessions', { id: session.id, completed_run_id: run.id });
      await settleRaceGoal(repo);
      return {
        message: `Run logged: ${formatDistance(km, units)} in ${formatDuration(duration)}.`,
        undo: async () => {
          if (session) await repo.save('run_plan_sessions', { id: session.id, completed_run_id: null });
          await repo.remove('runs', run.id);
          await settleRaceGoal(repo, { reopen: true });
        },
      };
    },
  };
}

const buildWorkout = (ctx) => ({
  submitLabel: 'Log workout',
  fields: [
    { label: 'Type', name: 'kind', type: 'select', required: true, options: options([['gym', 'Gym'], ['hike', 'Hike'], ['mobility', 'Mobility'], ['run', 'Run'], ['other', 'Other']]) },
    { label: 'Duration', name: 'duration_min', type: 'number', min: 1, step: 1, inputmode: 'numeric', required: true, suffix: 'min' },
    { ...dateField(ctx), wide: true },
    { label: 'Notes', name: 'notes', type: 'textarea', rows: 2, hint: 'Add sets and weights later in Fitness.' },
  ],
  async onSubmit(data) {
    const row = await ctx.repo.save('workouts', data);
    return { message: `Workout logged: ${data.duration_min} min.`, undo: undoRow(ctx.repo, 'workouts', row) };
  },
});

const buildMeditation = (ctx) => ({
  submitLabel: 'Log meditation',
  fields: [
    { label: 'Practice', name: 'kind', type: 'select', required: true, value: new Date().getHours() < 15 ? 'morning_meditation' : 'evening_cleaning', options: options([['morning_meditation', 'Morning meditation'], ['evening_cleaning', 'Evening cleaning'], ['prayer', 'Prayer']]) },
    { label: 'Minutes', name: 'minutes', type: 'number', min: 1, step: 1, inputmode: 'numeric', required: true, value: 30, suffix: 'min' },
    dateField(ctx),
    { label: 'Quality', name: 'quality', type: 'select', options: [NONE, ...options([[5, '5 (deep)'], [4, '4'], [3, '3 (settled)'], [2, '2'], [1, '1 (restless)']])] },
    { label: 'Notes', name: 'notes', type: 'textarea', rows: 2 },
  ],
  async onSubmit(data) {
    const row = await ctx.repo.save('meditation_sessions', { ...data, quality: data.quality ? Number(data.quality) : null });
    return { message: `Meditation logged: ${data.minutes} min.`, undo: undoRow(ctx.repo, 'meditation_sessions', row) };
  },
});

function slotNow() {
  const hour = new Date().getHours();
  if (hour < 11) return 'breakfast';
  if (hour < 16) return 'lunch';
  return hour < 18 ? 'snack' : 'dinner';
}

async function buildMeal(ctx) {
  const { repo } = ctx;
  const quick = (await repo.list('quick_meals', { orderBy: 'name' })).filter((m) => checkFood({ name: m.name, ingredients: m.ingredients ?? [] }).ok);
  const saveMeal = async (meal) => {
    const row = await repo.save('meals', meal);
    return { message: `Meal logged: ${meal.description}${meal.protein_g ? `, ${formatNumber(meal.protein_g)} g protein` : ''}.`, undo: undoRow(repo, 'meals', row) };
  };
  // Quick adds use the meal and date chosen in the form above them.
  const add = (chip, m) => ctx.instant(chip, () => saveMeal({
    date: chip.form.elements.date.value || ctx.today, slot: chip.form.elements.slot.value,
    description: m.name, protein_g: m.protein_g, kcal: m.kcal, quick_meal_id: m.id,
  }));
  const chips = quick.length > 0 && h('div', { class: 'span-2 stack stack--sm' },
    h('h3', null, 'Quick add'),
    h('div', { class: 'cluster' }, quick.map((m) => h('button', { type: 'button', class: 'chip', on: { click: (e) => add(e.currentTarget, m) } },
      m.name, m.protein_g ? h('span', { class: 'chip-meta' }, `${formatNumber(m.protein_g)} g`) : null))));
  return {
    submitLabel: 'Log meal',
    fields: [
      { label: 'Meal', name: 'slot', type: 'select', required: true, value: slotNow(), options: options([['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['snack', 'Snack']]) },
      dateField(ctx),
      chips,
      { label: 'Something else', name: 'description', required: true, wide: true, placeholder: 'What did you eat?' },
      { label: 'Protein', name: 'protein_g', type: 'number', min: 0, suffix: 'g' },
      { label: 'Energy', name: 'kcal', type: 'number', min: 0, suffix: 'kcal' },
    ],
    onSubmit: saveMeal,
  };
}

function buildWater(ctx) {
  const save = async (ml, date = ctx.today) => {
    const row = await ctx.repo.save('water_logs', { date, ml });
    const total = (await ctx.repo.list('water_logs', { from: date, to: date })).reduce((sum, w) => sum + Number(w.ml), 0);
    const target = ctx.settings?.water_target_ml;
    return { message: `${formatNumber(ml)} ml added. ${formatNumber(total / 1000, 1)}${target ? ` of ${formatNumber(target / 1000, 1)}` : ''} L today.`, undo: undoRow(ctx.repo, 'water_logs', row) };
  };
  return {
    submitLabel: 'Log water',
    fields: [
      h('div', { class: 'span-2 cluster' }, [250, 500, 750, 1000].map((ml) => h('button', {
        type: 'button', class: 'chip', on: { click: (e) => ctx.instant(e.currentTarget, () => save(ml)) },
      }, `${formatNumber(ml)} ml`))),
      { label: 'Other amount', name: 'ml', type: 'number', min: 1, step: 1, inputmode: 'numeric', required: true, suffix: 'ml', wide: true },
    ],
    onSubmit: (data) => save(data.ml),
  };
}

async function buildExpense(ctx) {
  const categories = await ctx.repo.list('categories', { where: { kind: 'expense' }, orderBy: 'sort' });
  return {
    submitLabel: 'Log expense',
    fields: [
      { label: 'Amount', name: 'amount', type: 'number', min: 0.01, step: 0.01, required: true, suffix: 'USD' },
      { label: 'Category', name: 'category_id', type: 'select', options: [{ value: '', label: 'No category' }, ...categories.map((c) => ({ value: c.id, label: c.name }))] },
      dateField(ctx),
      { label: 'Account', name: 'account', placeholder: 'Card, cash' },
      { label: 'Note', name: 'note', wide: true, placeholder: 'Where or what for' },
    ],
    async onSubmit(data) {
      const row = await ctx.repo.save('transactions', { ...data, kind: 'expense' });
      const category = categories.find((c) => c.id === data.category_id);
      return { message: `Expense logged: ${formatMoney(data.amount)}${category ? ` for ${category.name.toLowerCase()}` : ''}.`, undo: undoRow(ctx.repo, 'transactions', row) };
    },
  };
}

async function buildHabit(ctx) {
  const { repo, today, state } = ctx;
  const [habits, checks] = await Promise.all([repo.list('habits', { orderBy: 'sort' }), repo.list('habit_checks', { from: today, to: today })]);
  const visible = habits.filter((x) => x.active && (state.open || !x.gated_by_offer) && isHabitScheduled(x, today));
  if (!visible.length) return { body: emptyState({ title: 'No habits today', body: 'Add a habit or change its schedule in Habits.', actionLabel: 'Open habits', onAction: () => ctx.go('habits') }) };
  const count = new Map(checks.map((c) => [c.habit_id, Number(c.count)]));
  return {
    body: h('div', { class: 'checklist' }, visible.map((habit) => {
      const target = habit.target_per_day || 1;
      const meta = h('span', { class: 'check-row-meta' }, target > 1 ? `${count.get(habit.id) ?? 0} of ${target}` : '');
      if (target > 1) {
        const step = async (delta) => {
          const next = Math.max(0, (count.get(habit.id) ?? 0) + delta);
          await repo.checkHabit(habit.id, today, next);
          count.set(habit.id, next);
          meta.textContent = `${next} of ${target}`;
        };
        return h('div', { class: 'check-row' }, h('span', { class: 'check-row-text' }, habit.name), meta,
          h('button', { type: 'button', class: 'btn btn--ghost btn--icon', 'aria-label': `One less: ${habit.name}`, on: { click: () => ctx.attempt(() => step(-1)) } }, '−'),
          h('button', { type: 'button', class: 'btn btn--ghost btn--icon', 'aria-label': `One more: ${habit.name}`, on: { click: () => ctx.attempt(() => step(1)) } }, '+'));
      }
      const box = h('input', {
        type: 'checkbox', checked: (count.get(habit.id) ?? 0) >= 1,
        on: { change: async () => { if (!await ctx.attempt(() => repo.checkHabit(habit.id, today, box.checked ? 1 : 0))) box.checked = !box.checked; } },
      });
      return h('label', { class: 'check-row' }, box, h('span', { class: 'check-row-text' }, habit.name));
    })),
  };
}

async function buildApplication(ctx) {
  const { repo, today } = ctx;
  const companies = await repo.list('companies', { orderBy: 'name' });
  const company = field({ label: 'Company', name: 'company', required: true, hint: 'Pick one or type a new name.' });
  company.classList.add('span-2');
  company.querySelector('input').setAttribute('list', 'quicklog-companies');
  company.append(h('datalist', { id: 'quicklog-companies' }, companies.map((c) => h('option', { value: c.name }))));
  return {
    submitLabel: 'Log application',
    fields: [
      company,
      { label: 'Role', name: 'role', required: true, wide: true, placeholder: 'Robotics software engineer' },
      { label: 'Applied on', name: 'applied_on', type: 'date', value: today, max: today, required: true },
      { label: 'Status', name: 'status', type: 'select', options: options([['applied', 'Applied'], ['screen', 'Screen'], ['interview', 'Interview']]) },
      { label: 'Job link', name: 'link', type: 'url', wide: true, placeholder: 'https://' },
    ],
    async onSubmit(data) {
      const known = await findOrCreateCompany(repo, data.company);
      const followUp = addDays(data.applied_on, FOLLOW_UP_DAYS);
      const row = await repo.save('applications', {
        company_id: known.id, role: data.role, link: data.link, status: data.status,
        applied_on: data.applied_on, last_contact_on: data.applied_on, next_follow_up_on: followUp,
      });
      const event = await repo.save('application_events', { application_id: row.id, status_from: null, status_to: data.status, happened_on: data.applied_on });
      return {
        message: `Application to ${known.name} logged. Follow up on ${formatDay(followUp)}.`,
        undo: async () => { await repo.remove('application_events', event.id); await repo.remove('applications', row.id); },
      };
    },
  };
}

/** goal: the goal that must be open; null is always available. */
export const QUICK_TYPES = [
  { type: 'habit', label: 'Habit check', icon: 'habits', goal: null, build: buildHabit },
  { type: 'application', label: 'Application', icon: 'career', goal: null, build: buildApplication },
  { type: 'run', label: 'Run', icon: 'half', goal: 'half_marathon', build: buildRun },
  { type: 'workout', label: 'Workout', icon: 'fitness', goal: 'fitness_mind', build: buildWorkout },
  { type: 'meditation', label: 'Meditation', icon: 'mind', goal: 'fitness_mind', build: buildMeditation },
  { type: 'meal', label: 'Meal', icon: 'diet', goal: 'life_admin', build: buildMeal },
  { type: 'water', label: 'Water', icon: 'water', goal: 'life_admin', build: buildWater },
  { type: 'expense', label: 'Expense', icon: 'money', goal: 'life_admin', build: buildExpense },
];
