/** Sections of the Today page. Each takes plain data and returns an element. */
import { h } from '../dom.js';
import { badge, button, emptyState, icon, panel, progressBar } from '../components/index.js';
import { openApplicationForm, markFollowedUp } from '../applications.js';
import { addDays, formatDay, rangeDays } from '../../util/dates.js';
import { formatDistance, formatPace } from '../../util/format.js';
import { attempt, plural } from './habits-kit.js';

const TICK_DAYS = 14;
const SESSION = {
  easy: 'Easy run', long: 'Long run', tempo: 'Tempo run', intervals: 'Intervals', rest: 'Rest day', cross: 'Cross-training', race: 'Race day',
  stairs: 'Stair climb', weighted_hike: 'Weighted hike', cardio_base: 'Easy cardio', strength: 'Strength', back_to_back: 'Back-to-back hike',
};

/** Count habits step up on every tap; the small minus takes one back. */
function habitRow(repo, record, today) {
  const { habit, target, current } = record;
  const count = record.countOn(today);
  const done = count >= target;
  const set = (n) => attempt(() => repo.checkHabit(habit.id, today, n));
  const name = h('span', { class: 'habit-check-name' }, h('span', null, habit.name),
    current > 0 && h('span', { class: 'muted small' }, `${plural(current, 'day')} in a row`));
  const cls = ['habit-check', done && 'is-done'];
  if (target === 1) {
    const box = h('input', { type: 'checkbox', checked: done, dataset: { focus: `check-${habit.id}` }, on: { change: async () => { const want = box.checked; if (!await set(want ? 1 : 0)) box.checked = !want; } } });
    return h('li', { class: cls }, h('label', null, box, name, h('span', { class: 'habit-icon' }, icon(habit.icon || 'habits', 20))));
  }
  return h('li', { class: cls },
    h('button', { type: 'button', class: 'count-tap', dataset: { focus: `count-${habit.id}` }, 'aria-label': `${habit.name}: ${count} of ${target}. Add one`, on: { click: () => set(count + 1) } },
      h('span', { class: 'count-dial', 'aria-hidden': 'true' }, `${count}/${target}`), name),
    count > 0 && h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `One fewer: ${habit.name}`, on: { click: () => set(count - 1) } }, icon('minus', 20)));
}

/** @param {{repo: object, records: object[], today: string, hidden: number, navigate: Function}} o records from habitRecord() */
export function habitsPanel({ repo, records, today, hidden, navigate }) {
  const due = records.filter((r) => r.isScheduled(today));
  const done = due.filter((r) => r.countOn(today) >= r.target).length;
  return panel({ title: 'Habits', actions: due.length ? [h('span', { class: 'muted small num' }, done === due.length ? 'All done' : `${done} of ${due.length} done`)] : [] },
    due.length
      ? h('ul', { class: 'today-habits' }, due.map((r) => habitRow(repo, r, today)))
      : emptyState({
        title: records.length ? 'Nothing scheduled today' : 'No habits yet',
        body: records.length ? 'Your habits are set for other days.' : 'Add one thing you want to do every day.',
        actionLabel: records.length ? 'Open habits' : 'Add a habit', onAction: () => navigate('habits'),
      }),
    hidden > 0 && h('p', { class: 'muted small with-icon' }, icon('lock', 16), `${plural(hidden, 'more habit')} ${hidden === 1 ? 'joins' : 'join'} when your offer opens them.`));
}

/** The next career step, with the button that does it, and the week's two targets. */
export function careerPanel({ repo, action, week, hired, navigate }) {
  const due = action.kind === 'follow_up';
  const buttons = [];
  if (due && action.application) {
    buttons.push(button({ label: 'I followed up', kind: 'primary', onClick: () => attempt(() => markFollowedUp(repo, action.application)) }),
      button({ label: 'Open application', onClick: () => openApplicationForm(repo, action.application) }));
  } else if (due) buttons.push(button({ label: 'Open outreach', kind: 'primary', onClick: () => { navigate('career'); } }));
  else if (action.kind === 'target') buttons.push(button({ label: 'Add application', kind: 'primary', onClick: () => openApplicationForm(repo) }), button({ label: 'Open career', onClick: () => { navigate('career'); } }));
  else buttons.push(button({ label: 'Open career', onClick: () => { navigate('career'); } }));
  const meter = (label, value, max) => max > 0 && progressBar({ value, max, label, valueText: `${value} of ${max}`, showLabel: true });
  return panel({ class: 'next-step' },
    h('div', { class: 'next-step-head' },
      h('div', { class: 'cluster' }, h('h2', null, action.title), due && badge('Follow-up', 'warn')),
      h('p', { class: due ? 'text-due' : 'muted' }, action.detail)),
    h('div', { class: 'btn-row' }, buttons),
    !hired && h('div', { class: 'week-meters' },
      meter('Applications this week', week.applications, week.applicationTarget),
      meter('Outreach this week', week.outreach, week.outreachTarget)));
}

function sessionText({ plan, session }, units) {
  if (plan === 'half') {
    return [session.target_km > 0 && formatDistance(session.target_km, units), session.target_pace_s_per_km && `at ${formatPace(session.target_pace_s_per_km, units)}`].filter(Boolean).join(' ');
  }
  const { minutes, pack_kg: pack, floors } = session.target ?? {};
  return [minutes && `${minutes} min`, pack > 0 && `${pack} kg pack`, floors && `${floors} floors`].filter(Boolean).join(', ');
}

/** What the plans ask for today, and what has been logged. Shown only once a training goal is open. */
export function trainingPanel({ training, units, openLog, navigate }) {
  const { planned, runs, workouts } = training;
  const work = planned.filter((p) => p.session.kind !== 'rest');
  const shown = work.length ? work : planned.slice(0, 1);
  const extra = [...runs.map((r) => `Run, ${formatDistance(r.distance_km, units)}`), ...workouts.map((w) => `${w.kind[0].toUpperCase()}${w.kind.slice(1)}${w.duration_min ? `, ${w.duration_min} min` : ''}`)];
  const logged = extra.length > 0 && h('p', { class: 'muted small' }, `Logged today: ${extra.join('; ')}.`);
  if (!shown.length) {
    return panel({ title: 'Training' },
      extra.length ? logged : h('p', { class: 'muted' }, 'No session is planned for today. Any workout counts.'),
      h('div', { class: 'btn-row' }, button({ label: 'Log workout', icon: 'plus', kind: extra.length ? 'ghost' : 'primary', small: true, onClick: () => { openLog('workout'); } }),
        button({ label: 'See the plans', small: true, onClick: () => { navigate('train'); } })));
  }
  return panel({ title: 'Training' }, shown.map((p) => {
    const { session, plan, done } = p;
    const rest = session.kind === 'rest';
    const amount = sessionText(p, units);
    const isRun = plan === 'half' && session.kind !== 'cross';
    return h('div', { class: 'session' },
      h('div', { class: 'split' }, h('h3', { class: 'session-title' }, SESSION[session.kind] ?? session.kind, amount && h('span', { class: 'session-amount' }, amount)),
        done && !rest ? badge('Done', 'ok') : h('span', { class: 'muted small' }, plan === 'half' ? 'Half marathon' : 'Everest')),
      session.description && h('p', { class: 'muted small' }, session.description),
      !rest && !done && h('div', { class: 'btn-row' },
        button({ label: isRun ? 'Log run' : 'Log workout', kind: 'primary', small: true, icon: 'plus', onClick: () => { if (plan === 'ebc') navigate('ebc'); else openLog(isRun ? 'run' : 'workout'); } }),
        button({ label: 'Open plan', small: true, onClick: () => { navigate(plan); } })));
  }), logged);
}

/** Fourteen days of each habit as gauge ticks: lit when done, faint when it was not scheduled. */
export function streaksPanel({ records, today, navigate }) {
  const days = rangeDays(addDays(today, 1 - TICK_DAYS), today);
  const any = records.some((r) => r.current > 0 || r.longest > 0);
  return panel({ title: 'Streaks', class: 'panel--flat', actions: [{ label: 'Open habits', onClick: () => { navigate('habits'); } }] },
    h('p', { class: 'muted small' }, any ? `Last ${TICK_DAYS} days, today on the right.` : `The last ${TICK_DAYS} days light up here from your first check-in.`),
    h('ul', { class: 'streaks' }, records.map((r) => {
      const lit = days.filter((d) => r.countOn(d) >= r.target).length;
      return h('li', { class: 'streak' }, h('span', { class: 'streak-name' }, r.habit.name),
        h('span', { class: 'streak-ticks', role: 'img', 'aria-label': `Done on ${lit} of the last ${TICK_DAYS} days` }, days.map((d) => h('span', {
          dataset: { state: r.countOn(d) >= r.target ? 'done' : r.due(d) ? 'open' : 'off' }, title: formatDay(d),
        }))),
        h('span', { class: 'streak-count' }, h('strong', null, String(r.current)), h('span', { class: 'muted small' }, `${r.current === 1 ? ' day' : ' days'}${r.longest > r.current ? `, best ${r.longest}` : ''}`)));
    })));
}

/** Sunday, and later in the week while last week is still open. */
export function reviewBanner({ kind, note, navigate, week }) {
  if (kind === 'due') {
    return h('aside', { class: 'banner banner--violet' }, h('p', null, h('strong', null, 'The week closes today. '), 'Look back on it and set up the next one.'),
      button({ label: 'Review the week', kind: 'violet', onClick: () => { navigate('review', { week }); } }));
  }
  if (kind === 'open') {
    return h('aside', { class: 'banner' }, h('p', { class: 'muted' }, "Last week's review is still open."),
      button({ label: 'Review last week', small: true, onClick: () => { navigate('review', { week }); } }));
  }
  if (note) return h('aside', { class: 'week-note' }, h('p', { class: 'muted small' }, 'Your plan for this week'), h('p', null, note));
  return null;
}
