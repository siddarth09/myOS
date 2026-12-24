/** The workout editor: exercises, each with a compact grid of sets. */
import { h, field, nextId } from '../dom.js';
import { formModal, button, icon, toast } from '../components/index.js';
import { uuid } from '../../util/id.js';
import { dayInText, rescore } from './habits-kit.js';
import { byExercise, exerciseKey, kg, lastSets, newRecords, personalRecords, setsText } from './fitness-stats.js';

export const KINDS = { gym: 'Gym', run: 'Run', hike: 'Hike', mobility: 'Mobility', other: 'Other' };

const COLUMNS = [
  { key: 'weight_kg', label: 'kg', name: 'weight in kg', inputmode: 'decimal', min: 0, max: 1000, step: 'any' },
  { key: 'reps', label: 'Reps', name: 'reps', inputmode: 'numeric', min: 0, max: 1000, step: 1 },
  { key: 'rpe', label: 'RPE', name: 'RPE, effort from 1 to 10', inputmode: 'decimal', min: 1, max: 10, step: 0.5 },
];
const numberOf = (input) => (input.value.trim() === '' ? null : Number(input.value));

/** One exercise. sets: [{ id?, weight_kg, reps, rpe }] */
function exerciseBlock({ name = '', sets, listId, history, today, onRemove }) {
  const nameInput = h('input', { class: 'input', type: 'text', list: listId, value: name, maxlength: 80, autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'next', placeholder: 'Exercise name', 'aria-label': 'Exercise' });
  const body = h('div', { class: 'set-rows' });
  const last = h('div', { class: 'set-last small muted' });
  const rows = [];

  const relabel = () => rows.forEach((row, i) => {
    row.number.textContent = String(i + 1);
    const exercise = nameInput.value.trim() || 'exercise';
    COLUMNS.forEach((c) => row.inputs[c.key].setAttribute('aria-label', `${exercise}, set ${i + 1}, ${c.name}`));
    row.remove.setAttribute('aria-label', `Remove set ${i + 1} of ${exercise}`);
  });

  function addRow(set = {}, focus = false) {
    const inputs = Object.fromEntries(COLUMNS.map((c) => [c.key, h('input', {
      class: 'input', type: 'number', inputmode: c.inputmode, min: c.min, max: c.max, step: c.step, enterkeyhint: 'next', value: set[c.key] ?? '', on: { focus: (e) => e.target.select() },
    })]));
    const row = { id: set.id ?? uuid(), isNew: !set.id, inputs, number: h('span', { class: 'set-no' }) };
    row.remove = h('button', { type: 'button', class: 'btn btn--icon', on: { click: () => {
      const at = rows.indexOf(row);
      rows.splice(at, 1);
      row.el.remove();
      relabel();
      (rows[Math.min(at, rows.length - 1)]?.remove ?? add).focus();
      changed();
    } } }, icon('close', 18));
    row.el = h('div', { class: 'set-row' }, row.number, COLUMNS.map((c) => inputs[c.key]), row.remove);
    rows.push(row);
    body.append(row.el);
    relabel();
    if (focus) inputs[set.weight_kg === null || set.weight_kg === undefined || set.weight_kg === '' ? 'weight_kg' : 'reps'].focus();
  }
  const read = (row) => ({ id: row.id, isNew: row.isNew, ...Object.fromEntries(COLUMNS.map((c) => [c.key, numberOf(row.inputs[c.key])])) });
  const isBlank = (set) => set.weight_kg === null && set.reps === null;
  const copyLast = () => {
    const previous = rows.length ? read(rows.at(-1)) : {};
    addRow({ weight_kg: previous.weight_kg, reps: previous.reps }, true);
    changed();
  };
  const add = button({ label: 'Add set', icon: 'plus', small: true, onClick: () => { copyLast(); } });
  const changed = () => el.dispatchEvent(new Event('input', { bubbles: true }));

  function showLast() {
    const known = history.get(exerciseKey(nameInput.value));
    last.replaceChildren();
    if (!known) return;
    last.append(h('span', null, `Last time, ${dayInText(known.date, today)}: ${setsText(known.sets)}`));
    if (rows.every((row) => isBlank(read(row)))) {
      last.append(button({ label: 'Use these sets', small: true, onClick: () => {
        rows.splice(0).forEach((row) => row.el.remove());
        known.sets.forEach(({ weight_kg, reps }) => addRow({ weight_kg, reps }));
        showLast();
        rows[0].inputs.weight_kg.focus();
        changed();
      } }));
    }
  }

  nameInput.addEventListener('input', () => { relabel(); showLast(); });
  // Enter walks through the boxes; on the last one it starts the next set.
  const el = h('section', { class: 'exercise', 'aria-label': 'Exercise', on: { keydown: (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    const boxes = [nameInput, ...rows.flatMap((row) => [row.inputs.weight_kg, row.inputs.reps])];
    const effort = rows.find((row) => row.inputs.rpe === e.target); // optional, so it is not a stop of its own
    const at = boxes.indexOf(effort ? effort.inputs.reps : e.target);
    if (boxes[at + 1]) boxes[at + 1].focus();
    else copyLast();
  } } },
  h('div', { class: 'exercise-head' }, nameInput,
    h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': 'Remove this exercise', on: { click: () => { onRemove(api); } } }, icon('trash', 20))),
  last,
  h('div', { class: 'set-row set-row--head small muted', 'aria-hidden': 'true' }, h('span', null, 'Set'), COLUMNS.map((c) => h('span', null, c.label)), h('span')),
  body, h('div', null, add));

  sets.forEach((set) => addRow(set));
  showLast();
  const api = { el, nameInput, add, sets: () => rows.map(read).filter((s) => !isBlank(s)), name: () => nameInput.value.trim().replace(/\s+/g, ' ') };
  return api;
}

/**
 * Log or edit a workout.
 * @param {object} repo
 * @param {{workouts: object[], sets: object[], workout?: object, copyFrom?: object, draft?: object}} o
 *   copyFrom: start a new workout with that one's sets. draft: what an unsaved editor held.
 */
export function openWorkoutEditor(repo, { workouts, sets, workout, copyFrom, draft }) {
  const today = repo.today();
  const history = lastSets(workouts, sets, workout?.id);
  const source = workout ?? copyFrom;
  const existing = workout ? sets.filter((s) => s.workout_id === workout.id) : [];
  const id = draft?.id ?? workout?.id ?? uuid();
  const listId = nextId('exercises');
  const holder = h('div', { class: 'exercise-list' });
  const blocks = [];
  let saved = false;
  let touched = Boolean(draft);

  const remove = (block) => {
    const at = blocks.indexOf(block);
    blocks.splice(at, 1);
    block.el.remove();
    touched = true;
    (blocks[Math.min(at, blocks.length - 1)]?.nameInput ?? addExercise).focus();
  };
  const addBlock = (o, focus) => {
    const block = exerciseBlock({ ...o, listId, history, today, onRemove: remove });
    blocks.push(block);
    holder.append(block.el);
    if (focus) { block.nameInput.focus(); block.el.scrollIntoView({ block: 'nearest' }); }
  };
  const addExercise = button({ label: 'Add exercise', icon: 'plus', onClick: () => { addBlock({ sets: [{}] }, true); } });

  const starting = draft?.exercises ?? byExercise(source ? sets.filter((s) => s.workout_id === source.id) : [])
    .map((g) => ({ name: g.name, sets: g.sets.map((s) => (workout ? s : { weight_kg: s.weight_kg, reps: s.reps })) }));
  starting.forEach((g) => addBlock(g));
  if (!starting.length && !workout) addBlock({ sets: [{}] });

  const names = [...history.values()].sort((a, b) => b.uses - a.uses).map((e) => e.name);
  const values = draft?.values ?? { date: workout?.date ?? today, kind: source?.kind ?? 'gym', duration_min: workout?.duration_min, notes: workout?.notes };

  const modal = formModal({
    title: workout ? 'Edit workout' : copyFrom ? 'Repeat workout' : 'Log workout',
    submitLabel: workout ? 'Save workout' : 'Log workout',
    wide: true,
    fields: [
      field({ label: 'Date', name: 'date', type: 'date', required: true, max: today, value: values.date }),
      field({ label: 'Kind', name: 'kind', type: 'select', value: values.kind, options: Object.entries(KINDS).map(([value, label]) => ({ value, label })) }),
      h('fieldset', { class: 'span-2 stack' }, h('legend', { class: 'field-label' }, 'Exercises'),
        h('datalist', { id: listId }, names.map((name) => h('option', { value: name }))), holder, h('div', null, addExercise)),
      field({ label: 'Duration', name: 'duration_min', type: 'number', inputmode: 'numeric', min: 1, max: 1440, step: 1, suffix: 'min', value: values.duration_min }),
      { label: 'Notes', name: 'notes', type: 'textarea', rows: 2, value: values.notes },
    ],
    onSubmit: async (data) => {
      const rows = [];
      for (const block of blocks) {
        const name = block.name();
        const filled = block.sets();
        if (!name && filled.length) { block.nameInput.focus(); throw new Error('One exercise has sets but no name. Name it, or remove it.'); }
        if (name && !filled.length) { block.add.focus(); throw new Error(`${name} has no sets. Add weight or reps, or remove it.`); }
        for (const { isNew, ...set } of filled) rows.push({ ...set, workout_id: id, exercise: name, set_no: rows.length + 1 });
      }
      const before = personalRecords(workouts, sets);
      await repo.save('workouts', { id, date: data.date, kind: data.kind, duration_min: data.duration_min, notes: data.notes });
      // Only sets that differ are written, so an edit to one set queues one change.
      const old = new Map(existing.map((s) => [s.id, s]));
      const same = (a, b) => ['exercise', 'set_no', 'weight_kg', 'reps', 'rpe'].every((k) => (a[k] ?? null) === (b[k] ?? null));
      const changed = rows.filter((r) => !old.has(r.id) || !same(old.get(r.id), r));
      if (changed.length) await repo.saveMany('workout_sets', changed);
      const kept = new Set(rows.map((r) => r.id));
      const gone = existing.filter((s) => !kept.has(s.id)).map((s) => s.id);
      if (gone.length) await repo.removeMany('workout_sets', gone);
      saved = true;
      rescore(repo, data.date, workout?.date);
      const after = personalRecords([...workouts.filter((w) => w.id !== id), { id, date: data.date }], [...sets.filter((s) => s.workout_id !== id), ...rows]);
      const records = newRecords(before, after);
      toast(records.length ? `Workout saved. New heaviest: ${records.map((r) => `${r.name} ${kg(r.heaviest.weight)}`).join(', ')}.` : 'Workout saved.', { kind: 'ok' });
    },
    onDelete: workout && (async () => { await repo.remove('workouts', workout.id); saved = true; rescore(repo, workout.date); }),
    deleteLabel: 'Delete workout',
    deleteMessage: 'This removes the workout and its sets from every device.',
  });

  if (!source && !draft && matchMedia('(pointer: fine)').matches) blocks[0].nameInput.focus({ preventScroll: true });
  // A long session is a lot of typing; closing by accident must not lose it.
  modal.form.addEventListener('input', () => { touched = true; });
  modal.el.addEventListener('close', () => {
    if (saved || !touched) return;
    const { date, kind, duration_min, notes } = modal.form.elements;
    const kept = { id, values: { date: date.value, kind: kind.value, duration_min: duration_min.value, notes: notes.value },
      exercises: blocks.map((b) => ({ name: b.name(), sets: b.sets().map(({ isNew, id: setId, ...s }) => (isNew ? s : { id: setId, ...s })) })) };
    toast('Workout not saved.', { kind: 'warn', duration: 20000, actionLabel: 'Keep editing', onAction: () => openWorkoutEditor(repo, { workouts, sets, workout, draft: kept }) });
  });
  return modal;
}
