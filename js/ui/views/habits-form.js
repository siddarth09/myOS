/** Create and edit a habit. */
import { h, field } from '../dom.js';
import { formModal, icon, segmented } from '../components/index.js';
import { DAY_NAMES, DAY_SHORT, WEEK_ORDER } from './habits-stats.js';

const ICONS = [['habits', 'Checklist'], ['sun', 'Sun'], ['moon', 'Moon'], ['mind', 'Lotus'], ['journal', 'Journal'], ['sleep', 'Sleep'], ['water', 'Water'], ['protein', 'Egg'],
  ['diet', 'Bowl'], ['fitness', 'Dumbbell'], ['half', 'Runner'], ['bike', 'Bike'], ['send', 'Send'], ['code', 'Code'], ['career', 'Briefcase'], ['wallet', 'Wallet'], ['clock', 'Clock'], ['star', 'Star']];

const groupLabel = (text) => h('legend', { class: 'field-label' }, text);

/**
 * @param {object} repo
 * @param {{habit?: object, goals: object[], nextSort: number, sealed: boolean, onSaved?: (habit: object) => void}} o
 *   sealed: the offer is not in yet, so only ungated habits can be made and the gate choice is left out
 */
export function openHabitForm(repo, { habit, goals, nextSort, sealed, onSaved }) {
  const chosen = Array.isArray(habit?.schedule?.days) ? habit.schedule.days.map(Number) : null;
  const mode = chosen ? 'days' : habit?.schedule === 'weekdays' ? 'weekdays' : 'daily';
  const days = h('div', { class: 'habit-form-days', role: 'group', 'aria-label': 'Days', hidden: mode !== 'days' }, WEEK_ORDER.map((d) => h('label', null,
    h('input', { type: 'checkbox', name: `day${d}`, 'aria-label': DAY_NAMES[d], checked: chosen?.includes(d) ?? false }), h('span', { 'aria-hidden': 'true' }, DAY_SHORT[d]))));
  const goalOptions = goals.filter((g) => !sealed || g.gated_by_offer === false || g.key === habit?.goal_key).map((g) => ({ value: g.key, label: g.title }));
  const iconNames = ICONS.some(([name]) => name === habit?.icon) || !habit?.icon ? ICONS : [[habit.icon, habit.icon], ...ICONS];

  return formModal({
    title: habit ? 'Edit habit' : 'New habit',
    submitLabel: habit ? 'Save habit' : 'Add habit',
    fields: [
      field({ label: 'Name', name: 'name', value: habit?.name, required: true, maxlength: 80 }),
      field({ label: 'Goal it feeds', name: 'goal_key', type: 'select', options: goalOptions, value: habit?.goal_key ?? (sealed ? 'career' : 'life_admin') }),
      h('fieldset', { class: 'habit-form-group span-2' }, groupLabel('Schedule'),
        h('div', null, segmented({
          label: 'Schedule', name: 'mode', value: mode,
          options: [{ value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Weekdays' }, { value: 'days', label: 'Chosen days' }],
          onChange: (value) => { days.hidden = value !== 'days'; },
        })), days),
      field({ label: 'Times per day', name: 'target_per_day', type: 'number', inputmode: 'numeric', min: 1, max: 50, step: 1, required: true, value: habit?.target_per_day ?? 1, hint: 'The day counts once you reach this.' }),
      h('fieldset', { class: 'habit-form-group span-2' }, groupLabel('Icon'),
        h('div', { class: 'icon-choices' }, iconNames.map(([name, label]) => h('label', { class: 'icon-choice', title: label },
          h('input', { type: 'radio', name: 'icon', value: name, 'aria-label': label, checked: (habit?.icon ?? 'habits') === name }), h('span', null, icon(name)))))),
      !sealed && h('div', { class: 'span-2' }, field({ label: 'Needs the offer', name: 'gated_by_offer', type: 'checkbox', value: habit?.gated_by_offer ?? false, hint: 'Hidden, and left out of your score, whenever the offer gate is closed.' })),
      h('div', { class: 'span-2' }, field({ label: 'Active', name: 'active', type: 'checkbox', value: habit?.active ?? true, hint: 'Turn this off to pause the habit. Its history stays.' })),
    ],
    onSubmit: async (data) => {
      const picked = WEEK_ORDER.filter((d) => data[`day${d}`]).sort();
      if (!data.name) throw new Error('Give the habit a name.');
      if (data.mode === 'days' && !picked.length) throw new Error('Pick at least one day for this habit.');
      const saved = await repo.save('habits', {
        ...(habit ? { id: habit.id } : { sort: nextSort }),
        name: data.name, goal_key: data.goal_key, icon: data.icon, target_per_day: data.target_per_day, active: data.active,
        gated_by_offer: sealed ? habit?.gated_by_offer ?? false : data.gated_by_offer,
        schedule: data.mode === 'days' ? { days: picked } : data.mode,
      });
      onSaved?.(saved);
    },
    onDelete: habit && (() => repo.remove('habits', habit.id)),
    deleteLabel: 'Delete habit',
    deleteMessage: 'This removes the habit and every day you checked it. To stop for a while, pause it instead.',
  });
}
