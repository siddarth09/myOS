/** Forms for practice, trainer sessions, journal and sleep. */
import { formModal } from '../components/index.js';
import { field, h } from '../dom.js';
import { dayName, rescore, scale, toNumber } from './habits-kit.js';

export const PRACTICES = {
  morning_meditation: { label: 'Morning meditation', icon: 'sun', minutes: 30 },
  evening_cleaning: { label: 'Evening cleaning', icon: 'moon', minutes: 20 },
  prayer: { label: 'Prayer', icon: 'mind', minutes: 10 },
};
export const SITTINGS = { individual: 'Individual sitting', group: 'Group sitting' };
export const QUALITY = ['Restless', 'Uneven', 'Settled', 'Calm', 'Absorbed'];
export const MOODS = ['Low', 'Flat', 'Steady', 'Good', 'Bright'];
export const SLEEP_QUALITY = ['Poor', 'Broken', 'Fair', 'Good', 'Deep'];

const options = (map) => Object.entries(map).map(([value, o]) => ({ value, label: o.label ?? o }));
const dateField = (today, label = 'Date') => ({ label, name: 'date', type: 'date', required: true, max: today });
const minutesField = { label: 'Minutes', name: 'minutes', type: 'number', inputmode: 'numeric', min: 1, max: 1440, step: 1, required: true };

/** @param {object[]} sessions newest first, for the usual length of each practice */
export function openPracticeForm(repo, sessions, { kind = 'morning_meditation', entry, date } = {}) {
  const today = repo.today();
  const usual = (k) => sessions.find((s) => s.kind === k && s.minutes)?.minutes ?? PRACTICES[k].minutes;
  const { form } = formModal({
    title: entry ? 'Edit practice' : 'Log practice',
    submitLabel: entry ? 'Save practice' : 'Log practice',
    values: entry ?? { date: date ?? today, kind, minutes: usual(kind) },
    fields: [
      { label: 'Practice', name: 'kind', type: 'select', options: options(PRACTICES), wide: true },
      dateField(today), minutesField,
      scale({ label: 'Quality', name: 'quality', value: entry?.quality, words: QUALITY }),
      { label: 'Notes', name: 'notes', type: 'textarea', hint: 'What you observed, and the condition afterwards.' },
    ],
    onSubmit: async (data) => {
      await repo.save('meditation_sessions', { ...(entry && { id: entry.id }), ...data, quality: toNumber(data.quality) });
      rescore(repo, data.date, entry?.date);
    },
    onDelete: entry && (async () => { await repo.remove('meditation_sessions', entry.id); rescore(repo, entry.date); }),
    deleteLabel: 'Delete entry',
  });
  if (entry) return;
  // Follow the practice's usual length until a length is typed.
  let typed = false;
  form.elements.minutes.addEventListener('input', () => { typed = true; });
  form.elements.kind.addEventListener('change', (e) => { if (!typed) form.elements.minutes.value = usual(e.target.value); });
}

export function openTrainerForm(repo, sessions, entry) {
  const today = repo.today();
  const people = [...new Set(sessions.map((s) => s.with_whom).filter(Boolean))];
  const whom = field({ label: 'With', name: 'with_whom', value: entry?.with_whom, maxlength: 120, hint: 'A person, or the group and place.' });
  whom.control.setAttribute('list', 'trainer-people');
  whom.classList.add('span-2');
  formModal({
    title: entry ? 'Edit sitting' : 'Log sitting',
    submitLabel: entry ? 'Save sitting' : 'Log sitting',
    values: entry ?? { date: today, kind: 'individual', minutes: sessions[0]?.minutes ?? 30 },
    fields: [
      { label: 'Kind', name: 'kind', type: 'select', options: options(SITTINGS), wide: true },
      whom, h('datalist', { id: 'trainer-people' }, people.map((value) => h('option', { value }))),
      dateField(today), minutesField,
      { label: 'Notes', name: 'notes', type: 'textarea' },
    ],
    onSubmit: (data) => repo.save('trainer_sessions', { ...(entry && { id: entry.id }), ...data }),
    onDelete: entry && (() => repo.remove('trainer_sessions', entry.id)),
    deleteLabel: 'Delete sitting',
  });
}

export function openJournalForm(repo, entry) {
  formModal({
    title: entry ? 'Edit journal entry' : 'Write in journal', wide: true,
    submitLabel: 'Save entry',
    values: entry ?? { date: repo.today() },
    fields: [
      dateField(repo.today()),
      scale({ label: 'Mood', name: 'mood', value: entry?.mood, words: MOODS }),
      { label: 'Entry', name: 'body', type: 'textarea', rows: 8 },
    ],
    onSubmit: async (data) => {
      if (!data.body && !data.mood) throw new Error('Write something or choose a mood.');
      await repo.save('journal_entries', { ...(entry && { id: entry.id }), date: data.date, body: data.body, mood: toNumber(data.mood) });
    },
    onDelete: entry && (() => repo.remove('journal_entries', entry.id)),
    deleteLabel: 'Delete entry',
  });
}

/** One night per wake date: logging a night again corrects it. */
export function openSleepForm(repo, nights, entry) {
  const today = repo.today();
  const existing = entry ?? nights.find((n) => n.date === today);
  formModal({
    title: existing ? 'Edit sleep' : 'Log sleep',
    submitLabel: 'Save sleep',
    values: existing ?? { date: today },
    fields: [
      dateField(today, 'Woke up on'),
      { label: 'Sleep', name: 'hours', type: 'number', min: 0, max: 24, step: 'any', suffix: 'hours', required: true, hint: '7.5 is seven and a half hours.' },
      scale({ label: 'Quality', name: 'quality', value: existing?.quality, words: SLEEP_QUALITY }),
    ],
    onSubmit: async (data) => {
      const other = nights.find((n) => n.date === data.date && n.id !== existing?.id);
      if (other && entry) throw new Error(`${dayName(data.date, today)} already has a night logged. Edit that one instead.`);
      const id = other?.id ?? (existing && (entry || data.date === existing.date) ? existing.id : undefined);
      await repo.save('sleep_logs', { ...(id && { id }), date: data.date, hours: data.hours, quality: toNumber(data.quality) });
    },
    onDelete: existing && (() => repo.remove('sleep_logs', existing.id)),
    deleteLabel: 'Delete night',
  });
}
