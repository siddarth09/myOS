/** Habits: check in for today or an earlier day, manage habits, streaks and heatmaps (CLAUDE.md §7.10). */
import { h } from '../dom.js';
import { button, emptyState, icon, moduleHeader, panel, stat, toast } from '../components/index.js';
import { goalProgress } from '../goal-progress.js';
import { isUnlocked } from '../../core/gate.js';
import { addDays, formatDay, isValidIso, rangeDays, startOfWeek } from '../../util/dates.js';
import { attempt, dayName, groupBy, heatKey, heatmap, liveView, plural, rescore } from './habits-kit.js';
import { dayTotal, habitRecord, heatLevel, monthTotals, moveHabit, scheduleText } from './habits-stats.js';
import { openHabitForm } from './habits-form.js';

const TABLES = ['habits', 'habit_checks', 'offers', 'settings', 'goals', 'meals', 'transactions'];
const ITEM_WEEKS = 18;
const YEAR_WEEKS = 52;

/** @param {HTMLElement} root @param {{params: object, repo: object, navigate: Function}} ctx */
export async function render(root, { params, repo, navigate }) {
  const ui = { day: null, reorder: false };
  if (isValidIso(params.date) && params.date <= repo.today()) ui.day = params.date;
  const says = h('p', { class: 'sr-only', role: 'status' });

  async function load() {
    const [gate, habits, checks] = await Promise.all([repo.gateState(), repo.list('habits', { orderBy: 'sort' }), repo.list('habit_checks')]);
    const open = isUnlocked('life_admin', gate);
    return { gate, habits, checks, open, today: repo.today(), progress: open ? await goalProgress(repo, 'life_admin') : null };
  }

  const view = await liveView(root, repo, { styles: ['habits'], tables: TABLES, load, draw });
  return view.stop;

  function draw({ gate, habits, checks, open, today, progress }) {
    const day = ui.day && ui.day <= today ? ui.day : today;
    const byHabit = groupBy(checks, (c) => c.habit_id);
    const visible = habits.filter((x) => gate.open || !x.gated_by_offer);
    const active = visible.filter((x) => x.active);
    const paused = visible.filter((x) => !x.active);
    const hidden = habits.length - visible.length;
    const records = active.map((x) => habitRecord(x, byHabit.get(x.id) ?? [], today, gate.settings?.timezone));
    const edit = (habit) => openHabitForm(repo, {
      habit, goals: gate.goals, sealed: !gate.open, nextSort: Math.max(-1, ...habits.map((x) => x.sort)) + 1,
      onSaved: (saved) => { if (!habit) toast(`Added ${saved.name}.`, { kind: 'ok' }); },
    });
    const now = dayTotal(records, today);
    const add = { label: 'Add habit', icon: 'plus', onClick: () => { edit(); } };

    return [
      moduleHeader({
        title: 'Habits',
        ring: open && { value: progress, color: 'cyan', label: 'Life admin progress' },
        subtitle: now.scheduled ? (now.done === now.scheduled ? `All ${now.scheduled} done today.` : `${now.done} of ${now.scheduled} done today.`) : 'Nothing scheduled today.',
        actions: [add],
      }),
      !open && sealedNotice(hidden),
      says,
      !active.length
        ? panel({}, emptyState({
          title: paused.length ? 'Every habit is paused' : 'No habits yet',
          body: paused.length ? 'Resume one below, or add a new habit to check in on.' : 'Add the first thing you want to do on a schedule. It takes a name and the days it applies to.',
          actionLabel: 'Add habit', onAction: () => { edit(); },
        }))
        : h('div', { class: 'grid-12' },
          h('div', { class: 'col-5' }, checkIn(records, day, today)),
          h('div', { class: 'col-7' }, overall(records, today))),
      active.length > 0 && habitPanel(records, today, habits, edit),
      paused.length > 0 && pausedPanel(paused, edit),
    ];
  }

  function sealedNotice(hidden) {
    return h('section', { class: 'habit-sealed', 'aria-label': 'Sealed habits' }, icon('lock', 26),
      h('div', null, h('p', { class: 'habit-sealed-line' }, 'Unlocks with your offer.'),
        h('p', null, hidden ? `${plural(hidden, 'habit')} waiting behind the offer. The habits below count now.` : 'The rest of life admin is sealed. The habits below count now.')),
      button({ label: 'Drop offer letter', onClick: () => { navigate('offer'); } }));
  }

  function pickDay(iso) { ui.day = iso; view.redraw(); }

  function checkIn(records, day, today) {
    const week = rangeDays(addDays(today, -6), today);
    const due = records.filter((r) => r.isScheduled(day));
    const off = records.filter((r) => !r.isScheduled(day));
    const picker = h('input', { type: 'date', class: 'input habit-date', max: today, value: day, 'aria-label': 'Check in for another day',
      on: { change: (e) => { if (isValidIso(e.target.value) && e.target.value <= today) pickDay(e.target.value); } } });
    return panel({ title: `Check in: ${day === today ? 'today' : dayName(day, today)}`, actions: [picker] },
      h('div', { class: 'day-strip', role: 'group', 'aria-label': 'Last seven days' }, week.map((iso) => {
        const total = dayTotal(records, iso);
        const text = total.scheduled ? `${total.done}/${total.scheduled}` : '–';
        return h('button', {
          type: 'button', class: ['day-pick', total.scheduled > 0 && total.done === total.scheduled && 'is-full'], 'aria-pressed': String(iso === day),
          'aria-label': `${formatDay(iso)}, ${total.done} of ${total.scheduled} done`, on: { click: () => pickDay(iso) },
        }, h('span', null, formatDay(iso, { weekday: 'short' })), h('strong', null, String(Number(iso.slice(8)))), h('span', null, text));
      })),
      due.length > 0 ? h('div', null, due.map((r) => checkRow(r, day))) : h('p', { class: 'muted' }, 'No habit is scheduled for this day.'),
      off.length > 0 && h('p', { class: 'muted small' }, `Not scheduled: ${off.map((r) => r.habit.name).join(', ')}.`));
  }

  function checkRow({ habit, target, countOn }, day) {
    const count = countOn(day);
    const done = count >= target;
    const set = async (n) => {
      const ok = await attempt(() => repo.checkHabit(habit.id, day, n));
      if (ok) rescore(repo, day);
      return ok;
    };
    const glyph = h('span', { class: 'habit-icon' }, icon(habit.icon || 'habits', 20));
    const cls = ['habit-check', done && 'is-done'];
    if (target === 1) {
      const box = h('input', { type: 'checkbox', checked: done, on: { change: async () => { const want = box.checked; if (!await set(want ? 1 : 0)) box.checked = !want; } } });
      return h('div', { class: cls }, h('label', null, box, h('span', { class: 'habit-check-name' }, h('span', null, habit.name)), glyph));
    }
    return h('div', { class: cls }, glyph, h('div', { class: 'habit-check-name' }, h('span', null, habit.name)),
      h('div', { class: 'stepper', role: 'group', 'aria-label': habit.name },
        h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `One fewer: ${habit.name}`, 'aria-disabled': count === 0 ? 'true' : null, on: { click: () => { if (count > 0) set(count - 1); } } }, icon('minus', 20)),
        h('span', { class: 'stepper-count', 'aria-label': `${count} of ${target}` }, `${count} / ${target}`),
        h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `One more: ${habit.name}`, on: { click: () => set(count + 1) } }, icon('plus', 20))));
  }

  function overall(records, today) {
    const from = addDays(startOfWeek(today), -7 * (YEAR_WEEKS - 1));
    const started = records.map((r) => r.start).sort()[0];
    const months = monthTotals(records, today, started > from ? started : from);
    const sums = months.reduce((a, m) => ({ done: a.done + m.done, scheduled: a.scheduled + m.scheduled, full: a.full + m.full, days: a.days + m.days }), { done: 0, scheduled: 0, full: 0, days: 0 });
    const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
    return panel({ title: 'All habits' },
      h('div', { class: 'stat-row' },
        stat({ label: 'Days with everything done', value: String(sums.full), note: `of ${sums.days} so far` }),
        stat({ label: 'Check-ins made', value: `${pct(sums.done, sums.scheduled)}`, unit: '%', note: `${sums.done} of ${sums.scheduled} scheduled` })),
      h('div', { class: 'scroll-x', tabindex: '0', role: 'group', 'aria-label': 'Year heatmap, scrolls sideways' }, heatmap({
        todayIso: today, weeks: YEAR_WEEKS, months: true,
        label: `Last ${YEAR_WEEKS} weeks, all habits: ${sums.done} of ${sums.scheduled} scheduled check-ins done, ${plural(sums.full, 'day')} complete.`,
        cell: (iso) => { const t = dayTotal(records, iso); return { level: heatLevel(t.fraction), text: t.scheduled ? `${t.done} of ${t.scheduled} done` : 'nothing scheduled' }; },
      })),
      heatKey(),
      h('details', { class: 'chart-table' }, h('summary', null, 'View as table'), h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('caption', { class: 'sr-only' }, 'All habits by month'),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Month'), h('th', { scope: 'col', class: 'num' }, 'Check-ins'), h('th', { scope: 'col', class: 'num' }, 'Share'), h('th', { scope: 'col', class: 'num' }, 'Full days'))),
        h('tbody', null, months.map((m) => h('tr', null, h('th', { scope: 'row' }, formatDay(m.month, { month: 'short', year: 'numeric' })),
          h('td', { class: 'num' }, `${m.done} of ${m.scheduled}`), h('td', { class: 'num' }, `${pct(m.done, m.scheduled)}%`), h('td', { class: 'num' }, `${m.full} of ${m.days}`))))))));
  }

  function habitPanel(records, today, all, edit) {
    const ids = records.map((r) => r.habit.id);
    const move = async (habit, step) => {
      const changed = moveHabit(all, ids, habit.id, step);
      if (!changed.length) return;
      if (await attempt(() => repo.saveMany('habits', changed))) says.textContent = `${habit.name} moved to ${ids.indexOf(habit.id) + step + 1} of ${ids.length}.`;
    };
    return panel({
      title: 'Your habits',
      actions: ids.length > 1 ? [{ label: ui.reorder ? 'Done reordering' : 'Reorder', onClick: () => { ui.reorder = !ui.reorder; view.redraw(); } }] : [],
    }, h('div', { class: 'habit-list' }, records.map((r, i) => {
      const { habit } = r;
      const tool = (name, label, fn, disabled) => h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': label, 'aria-disabled': disabled ? 'true' : null, on: { click: () => { if (!disabled) fn(); } } }, icon(name, 20));
      const facts = `${r.month.done} of ${r.month.scheduled} scheduled days in the last 30`;
      return h('article', { class: 'habit-item', 'aria-label': habit.name },
        h('div', { class: 'habit-item-head' }, h('span', { class: 'habit-icon' }, icon(habit.icon || 'habits', 22)),
          h('div', { class: 'habit-item-text' }, h('h3', null, habit.name),
            h('p', { class: 'muted small' }, scheduleText(habit), r.target > 1 && `, ${r.target} times a day`)),
          h('div', { class: 'habit-item-tools' }, ui.reorder
            ? [tool('up', `Move ${habit.name} up`, () => move(habit, -1), i === 0), tool('down', `Move ${habit.name} down`, () => move(habit, 1), i === records.length - 1)]
            : tool('edit', `Edit ${habit.name}`, () => edit(habit)))),
        !ui.reorder && h('div', { class: 'habit-record' }, h('p', { class: 'habit-facts' },
          h('span', null, 'Current streak ', h('strong', null, String(r.current))),
          h('span', null, 'Longest ', h('strong', null, String(r.longest))),
          h('span', null, h('strong', null, `${r.month.done} of ${r.month.scheduled}`), ' in 30 days'))),
        !ui.reorder && heatmap({
          todayIso: today, weeks: ITEM_WEEKS,
          label: `${habit.name}, last ${ITEM_WEEKS} weeks. Done ${facts}. Current streak ${r.current}, longest ${r.longest}.`,
          cell: (iso) => {
            const n = r.countOn(iso);
            if (!r.isScheduled(iso) && !n) return { level: 'none', text: 'not scheduled' };
            return { level: heatLevel(r.fraction(iso)), text: r.target > 1 ? `${n} of ${r.target}` : n ? 'done' : 'not done' };
          },
        }));
    })));
  }

  function pausedPanel(paused, edit) {
    return panel({ title: 'Paused', class: 'panel--flat' }, h('div', { class: 'rows' }, paused.map((habit) => h('div', { class: 'row row--done' },
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, habit.name), h('div', { class: 'row-meta' }, scheduleText(habit))),
      button({ label: 'Resume', small: true, onClick: () => attempt(() => repo.save('habits', { id: habit.id, active: true })) }),
      h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `Edit ${habit.name}`, on: { click: () => edit(habit) } }, icon('edit', 20))))));
  }
}
