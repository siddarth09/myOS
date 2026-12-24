/** Log, edit and delete a run, keeping its link to the planned session right on both sides. */
import { h, mount } from '../dom.js';
import { confirmDialog, formModal, toast } from '../components/index.js';
import { addDays, formatDay } from '../../util/dates.js';
import { formatDistance, formatDuration, formatPace, kmToMi, miToKm, parseDuration } from '../../util/format.js';
import { settleRaceGoal } from '../training-plans.js';

export const RUN_KINDS = { easy: 'Easy', long: 'Long', tempo: 'Tempo', intervals: 'Intervals', race: 'Race' };
const NEARBY_DAYS = 6;
const EFFORT = { 1: '1 (very easy)', 5: '5 (steady)', 10: '10 (all out)' };

const linkSession = (repo, id, runId) => repo.save('run_plan_sessions', { id, completed_run_id: runId });

/** Delete a run and free its planned session. Offers undo. */
export async function deleteRun(repo, run) {
  const linked = await repo.list('run_plan_sessions', { where: { completed_run_id: run.id } });
  for (const s of linked) await linkSession(repo, s.id, null);
  await repo.remove('runs', run.id);
  await settleRaceGoal(repo, { reopen: true });
  toast('Run deleted.', {
    actionLabel: 'Undo',
    onAction: async () => {
      try {
        await repo.save('runs', { id: run.id, deleted_at: null });
        for (const s of linked) await linkSession(repo, s.id, run.id);
        await settleRaceGoal(repo);
      } catch (err) { toast(err.message, { kind: 'error' }); }
    },
  });
}

export async function askDeleteRun(repo, run, units) {
  if (!await confirmDialog({
    title: 'Delete this run?', message: `${formatDistance(run.distance_km, units)} on ${formatDay(run.date)}. A planned session linked to it becomes open again.`,
    confirmLabel: 'Delete run', danger: true,
  })) return;
  try { await deleteRun(repo, run); } catch (err) { toast(err.message, { kind: 'error' }); }
}

/**
 * @param {object} repo
 * @param {{ run?: object, session?: object, date?: string }} [o] run: edit it. session: log against it.
 */
export async function openRunForm(repo, { run, session, date } = {}) {
  const todayIso = repo.today();
  const [settings, all] = await Promise.all([repo.settings(), repo.list('run_plan_sessions', { orderBy: 'date' })]);
  const units = settings?.units ?? 'km';
  const show = (km) => (km ? Number((units === 'mi' ? kmToMi(Number(km)) : Number(km)).toFixed(2)) : null);
  const open = all.filter((s) => !['rest', 'cross'].includes(s.kind) && (!s.completed_run_id || s.completed_run_id === run?.id));
  const startDate = run?.date ?? date ?? (session && session.date < todayIso ? session.date : todayIso);
  const startLink = run ? run.plan_session_id : (session ?? open.find((s) => s.date === startDate))?.id;

  const pace = h('p', { class: 'run-pace span-2', 'aria-live': 'polite' });
  const modal = formModal({
    title: run ? 'Edit run' : 'Log run',
    submitLabel: run ? 'Save run' : 'Log run',
    values: run && { ...run, distance: show(run.distance_km), time: run.duration_s ? formatDuration(run.duration_s) : '', plan_session_id: '' },
    fields: [
      { label: 'Date', name: 'date', type: 'date', required: true, max: todayIso, value: startDate },
      { label: 'Type', name: 'kind', type: 'select', options: Object.entries(RUN_KINDS).map(([value, label]) => ({ value, label })), value: 'easy' },
      { label: 'Distance', name: 'distance', type: 'number', min: 0.1, max: 500, step: 0.01, required: true, suffix: units },
      { label: 'Time', name: 'time', required: true, placeholder: '32:30', hint: 'mm:ss or h:mm:ss' },
      pace,
      { label: 'Planned session', name: 'plan_session_id', type: 'select', wide: true, options: [] },
      { label: 'Effort', name: 'effort', type: 'select', wide: true, options: [{ value: '', label: 'Not rated' }, ...Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: EFFORT[i + 1] ?? i + 1 }))] },
      { label: 'Notes', name: 'notes', type: 'textarea', rows: 2, maxlength: 2000 },
    ],
    onSubmit: (data) => save(data),
    onDelete: run && (() => deleteRun(repo, run)),
    deleteLabel: 'Delete run',
    deleteMessage: 'A planned session linked to it becomes open again.',
  });
  const { date: dateInput, kind, distance, time, plan_session_id: link } = modal.form.elements;

  /** Sessions near the date; the one on that day is chosen unless the user has picked. */
  function fillSessions(chosen) {
    const day = dateInput.value;
    const near = open.filter((s) => s.id === chosen || (day && s.date >= addDays(day, -NEARBY_DAYS) && s.date <= addDays(day, NEARBY_DAYS)));
    mount(link, h('option', { value: '' }, near.length ? 'Not part of the plan' : 'No open session near this day'),
      near.map((s) => h('option', { value: s.id }, `${formatDay(s.date)}: ${RUN_KINDS[s.kind].toLowerCase()}, ${formatDistance(s.target_km, units)}`)));
    link.value = chosen ?? '';
  }
  const applySession = () => {
    const s = open.find((x) => x.id === link.value);
    if (s) kind.value = s.kind;
  };
  function showPace() {
    const seconds = parseDuration(time.value);
    const km = Number(distance.value) * (units === 'mi' ? miToKm(1) : 1);
    const target = open.find((s) => s.id === link.value)?.target_pace_s_per_km;
    const text = seconds && km > 0 ? formatPace(seconds / km, units) : null;
    mount(pace, text ? [h('span', { class: 'run-pace-value' }, text), ' pace'] : 'Pace shows here once distance and time are in.',
      target && ` · target ${formatPace(target, units)}`);
  }

  let picked = Boolean(run || session);
  fillSessions(startLink);
  if (!run) applySession();
  showPace();
  link.addEventListener('change', () => { picked = true; applySession(); showPace(); });
  dateInput.addEventListener('change', () => {
    fillSessions(picked ? link.value : open.find((s) => s.date === dateInput.value)?.id);
    if (!picked) applySession();
    showPace();
  });
  modal.form.addEventListener('input', showPace);

  async function save(data) {
    const duration = parseDuration(data.time);
    if (!duration) throw new Error('Enter the time as mm:ss or h:mm:ss, for example 32:30.');
    if (data.date > todayIso) throw new Error('Pick today or an earlier day.');
    const sessionId = data.plan_session_id;
    // Someone may edit only the notes: do not let mile rounding change the stored distance.
    const km = run && data.distance === show(run.distance_km) ? Number(run.distance_km)
      : Number((units === 'mi' ? miToKm(data.distance) : data.distance).toFixed(3));
    const saved = await repo.save('runs', {
      ...(run && { id: run.id }), date: data.date, distance_km: km, duration_s: duration, kind: data.kind,
      effort: data.effort ? Number(data.effort) : null, notes: data.notes, plan_session_id: sessionId,
    });
    for (const s of all) if (s.completed_run_id === saved.id && s.id !== sessionId) await linkSession(repo, s.id, null);
    if (sessionId) await linkSession(repo, sessionId, saved.id);
    const finished = await settleRaceGoal(repo, { reopen: Boolean(run) });
    toast(finished ? `Race logged: ${formatDuration(duration)}. Half marathon goal complete.`
      : `Run ${run ? 'saved' : 'logged'}: ${formatDistance(km, units)} at ${formatPace(duration / km, units)}.`, { kind: 'ok' });
  }
}
