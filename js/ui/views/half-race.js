/** Race card, race form, and the generate / regenerate / realign conversations. */
import { h } from '../dom.js';
import { button, confirmDialog, formModal, panel, stat, toast } from '../components/index.js';
import { diffDays, formatDay } from '../../util/dates.js';
import { formatDistance, formatDuration, formatPace, kmToMi, miToKm, parseDuration, plural } from '../../util/format.js';
import { createTrainingPlans, findClashes, settleRaceGoal } from '../training-plans.js';
import { LONG_DATE, notice } from './half-shared.js';

const HALF_KM = 21.0975;

const MODE_TOAST = {
  full: 'Half plan ready.',
  compressed: 'Half plan ready. Fewer than 16 weeks left, so early weeks were dropped.',
  finish_safely: 'Half plan ready. Fewer than 8 weeks left, so it aims for a safe finish.',
};

/** Rebuild the half plan, then offer to fit the Everest plan around it. */
async function regenerateHalf(repo) {
  const { half } = await createTrainingPlans(repo, { only: 'half', replaceFuture: true });
  if (half.skipped) throw new Error('The plan could not be rebuilt because this goal is sealed.');
  toast(half.created ? MODE_TOAST[half.mode] : 'No sessions left to plan before this race date.', { kind: half.created ? 'ok' : 'warn' });
  const todayIso = repo.today();
  const [runs, treks] = await Promise.all([repo.list('run_plan_sessions'), repo.list('trek_plan_sessions')]);
  if (!treks.some((s) => s.date > todayIso && !s.completed)) return;
  const clashes = findClashes(runs, treks, todayIso);
  const found = clashes.length
    ? `${plural(clashes.length, 'day')} now ${clashes.length === 1 ? 'has' : 'have'} both a long run and a long hike, first on ${formatDay(clashes[0])}.`
    : 'No long run and long hike share a day, but your runs have moved and the trek plan was fitted around the old ones.';
  const yes = await confirmDialog({
    title: 'Realign Everest training too?',
    message: `${found} Realigning replaces future trek sessions that are not completed.`,
    confirmLabel: 'Realign Everest plan', cancelLabel: 'Keep it as it is',
  });
  if (!yes) return;
  await createTrainingPlans(repo, { only: 'ebc', replaceFuture: true });
  toast('Everest plan realigned with your runs.', { kind: 'ok' });
}

/** Ask for the starting point, then create or rebuild the plan. */
export async function openPlanForm(repo, { exists }) {
  const settings = await repo.settings();
  const units = settings?.units ?? 'km';
  const show = (km) => Number((units === 'mi' ? kmToMi(Number(km)) : Number(km)).toFixed(1));
  const toKm = (n) => Number((units === 'mi' ? miToKm(n) : n).toFixed(1));
  formModal({
    title: exists ? 'Regenerate future sessions' : 'Build your plan',
    submitLabel: exists ? 'Regenerate plan' : 'Build plan',
    fields: [
      { label: 'Distance you run in a week now', name: 'weekly', type: 'number', min: 0, max: 200, step: 0.1, required: true, suffix: units, value: show(settings?.base_weekly_km ?? 15) },
      { label: 'Longest recent run', name: 'long', type: 'number', min: 0, max: 60, step: 0.1, required: true, suffix: units, value: show(settings?.long_run_km ?? 8) },
      h('p', { class: 'muted small span-2' }, exists
        ? 'Replaces sessions after today that have no logged run. Past sessions and every run stay. If you logged more than this in the last four weeks, the plan uses that.'
        : 'The plan builds up from here to race day.'),
    ],
    onSubmit: async ({ weekly, long }) => {
      await repo.updateSettings({ base_weekly_km: toKm(weekly), long_run_km: toKm(long) });
      if (exists) { setTimeout(() => regenerateHalf(repo).catch((err) => toast(err.message, { kind: 'error' }))); return; }
      const { half } = await createTrainingPlans(repo, { only: 'half' });
      if (!half.created) throw new Error('The race date has passed. Change it first, then build the plan.');
      toast(MODE_TOAST[half.mode], { kind: 'ok' });
    },
  });
}

export function openRaceForm(repo, race, { hasPlan }) {
  formModal({
    title: 'Edit race',
    submitLabel: 'Save race',
    values: { ...race, goal_time: race.goal_time_s ? formatDuration(race.goal_time_s) : '' },
    fields: [
      { label: 'Race', name: 'name', required: true, maxlength: 120, wide: true },
      { label: 'Date', name: 'race_date', type: 'date', required: true },
      { label: 'Goal time', name: 'goal_time', placeholder: '2:10:00', hint: 'h:mm:ss. Sets target paces.' },
      { label: 'Notes', name: 'notes', type: 'textarea', rows: 3, maxlength: 4000, placeholder: 'Bib pickup, travel, race-day plan' },
    ],
    onSubmit: async (data) => {
      const goalTime = data.goal_time ? parseDuration(data.goal_time) : null;
      if (data.goal_time && !goalTime) throw new Error('Enter the goal time as h:mm:ss, for example 2:10:00.');
      if (goalTime && (goalTime < 3000 || goalTime > 6 * 3600)) throw new Error('A half marathon goal should be between 50 minutes and 6 hours. Use h:mm:ss, for example 2:10:00.');
      const moved = data.race_date !== race.race_date;
      await repo.save('races', { id: race.id, name: data.name, race_date: data.race_date, goal_time_s: goalTime, notes: data.notes });
      if (moved) {
        const goal = await repo.first('goals', { key: 'half_marathon' });
        if (goal) await repo.save('goals', { id: goal.id, target_date: data.race_date });
        await settleRaceGoal(repo, { reopen: true });
      }
      if (hasPlan && (moved || goalTime !== (race.goal_time_s ?? null))) setTimeout(() => askRegenerate(repo, moved));
    },
  });
}

async function askRegenerate(repo, moved) {
  const yes = await confirmDialog({
    title: 'Regenerate future sessions?',
    message: `${moved ? 'The race date changed.' : 'The goal time changed, which moves your target paces.'} This replaces sessions after today that have no logged run. Past sessions and every run stay.`,
    confirmLabel: 'Regenerate sessions', cancelLabel: 'Keep the current plan',
  });
  if (!yes) return;
  try { await regenerateHalf(repo); } catch (err) { toast(err.message, { kind: 'error' }); }
}

/** The number that leads the page: days to go, or the finish. */
export function raceCard(repo, { race, raceRun, sessions, units, todayIso }) {
  const days = diffDays(todayIso, race.race_date);
  const lead = raceRun
    ? stat({ label: 'Finished', value: raceRun.duration_s ? formatDuration(raceRun.duration_s) : 'Done', note: `${formatPace(raceRun.duration_s ? raceRun.duration_s / raceRun.distance_km : null, units)} on ${formatDay(raceRun.date, LONG_DATE)}`, large: true })
    : stat({ label: 'Race day', value: days > 0 ? days : days === 0 ? 'Today' : 'Passed', unit: days > 0 ? (days === 1 ? 'day to go' : 'days to go') : null, note: formatDay(race.race_date, LONG_DATE), large: true });
  return panel({ title: race.name, class: 'col-5 race-card', actions: [{ label: 'Edit race', icon: 'edit', onClick: () => openRaceForm(repo, race, { hasPlan: sessions.length > 0 }) }] },
    lead,
    h('div', { class: 'stat-row' },
      stat({ label: 'Goal time', value: race.goal_time_s ? formatDuration(race.goal_time_s) : 'Not set', note: race.goal_time_s ? `${formatPace(race.goal_time_s / HALF_KM, units)} average` : 'Set it for target paces' }),
      stat({ label: 'Distance', value: formatDistance(HALF_KM, units) })),
    race.notes && h('p', { class: 'race-notes small' }, race.notes),
    sessions.length > 0 && !raceRun && h('div', null, button({ label: 'Regenerate plan', icon: 'repeat', small: true, onClick: () => openPlanForm(repo, { exists: true }) })));
}

/** Says plainly when the plan is shorter than it should be. */
export function modeNotice(mode, { race, todayIso, raceRun }) {
  if (raceRun || race.race_date < todayIso || !mode || mode === 'full') return null;
  if (mode === 'finish_safely') {
    return notice({
      warn: true, title: 'Finish-safely plan',
      body: 'Fewer than 8 weeks were left when this plan was made. It has no speed work and uses walk breaks. The goal is to finish well, not fast. If anything hurts, rest or move to a later race.',
    });
  }
  return notice({ title: 'Compressed plan', body: 'Fewer than 16 weeks were left when this plan was made, so the early weeks were dropped. The three-week taper before the race is kept.' });
}
