/** Mind: Heartfulness practice, sittings given as a trainer, journal, mood and sleep (CLAUDE.md §7.7). */
import { h } from '../dom.js';
import { badge, barChart, button, emptyState, icon, moduleHeader, panel, renderSealed, sparkline, stat } from '../components/index.js';
import { goalProgress } from '../goal-progress.js';
import { isUnlocked } from '../../core/gate.js';
import { currentStreak, longestStreak } from '../../core/streaks.js';
import { formatNumber, plural } from '../../util/format.js';
import { addDays, startOfMonth } from '../../util/dates.js';
import { askDelete, dayInText, dayName, groupBy, heatKey, heatmap, lastWeeks, rowList, shortDay } from './habits-kit.js';
import { MOODS, PRACTICES, QUALITY, SITTINGS, SLEEP_QUALITY, openJournalForm, openPracticeForm, openSleepForm, openTrainerForm } from './mind-forms.js';
import { withSource } from './health-source.js';
import { live } from '../live.js';

const GOAL = 'fitness_mind';
const HEAT_WEEKS = 18;
const CHART_WEEKS = 12;
const TREND = 14;
const TABLES = ['meditation_sessions', 'trainer_sessions', 'journal_entries', 'sleep_logs'];

const total = (rows) => rows.reduce((sum, r) => sum + (Number(r.minutes) || 0), 0);
const average = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const minutes = (n) => `${formatNumber(n)} min`;

/** @param {HTMLElement} root @param {{repo: object, navigate: Function}} ctx */
export async function render(root, { repo, navigate }) {
  const ui = {};

  async function load() {
    const gate = await repo.gateState();
    if (!isUnlocked(GOAL, gate)) return { sealed: true, gate };
    const [practice, sittings, journal, nights] = await Promise.all(TABLES.map((t) => repo.list(t, { orderBy: 'date', desc: true })));
    return { gate, practice, sittings, journal, nights, progress: await goalProgress(repo, GOAL), today: repo.today() };
  }

  const view = await live(root, repo, { styles: ['habits', 'mind'], tables: [...TABLES, 'workouts', 'offers', 'settings', 'goals'], load, draw });
  return view.stop;

  function draw({ sealed, gate, practice, sittings, journal, nights, progress, today }) {
    if (sealed) {
      const frame = document.createDocumentFragment();
      renderSealed(frame, GOAL, { goal: gate.goals.find((g) => g.key === GOAL), navigate });
      return [frame];
    }
    const redraw = () => view.redraw();
    const byDay = groupBy(practice, (s) => s.date);
    const days = [...byDay.keys()];
    const streak = currentStreak(days, today);
    const log = (kind) => { openPracticeForm(repo, practice, { kind }); };

    return [
      moduleHeader({
        title: 'Mind',
        ring: { value: progress, color: 'violet', label: 'Fitness and mind progress' },
        subtitle: !practice.length ? 'Log a practice to begin the record.' : streak ? `Practiced ${plural(streak, 'day')} in a row. Longest: ${plural(longestStreak(days), 'day')}.` : `Last practice: ${dayInText(practice[0].date, today)}. Longest run: ${plural(longestStreak(days), 'day')}.`,
        actions: [{ label: 'Log practice', icon: 'plus', kind: 'violet', onClick: () => { log(nextPractice()); } }, { label: 'Write in journal', icon: 'journal', kind: 'ghost', onClick: () => { openJournalForm(repo); } }],
      }),
      h('div', { class: 'grid-12' },
        h('div', { class: 'col-7 stack stack--lg' }, todayPanel(), practiceLog(), journalPanel()),
        h('div', { class: 'col-5 stack stack--lg' }, minutesPanel(), consistencyPanel(), sleepPanel(), trainerPanel())),
    ];

    /** The first practice not yet logged today, in the order of the day. */
    function nextPractice() {
      const done = new Set((byDay.get(today) ?? []).map((s) => s.kind));
      return Object.keys(PRACTICES).find((k) => !done.has(k)) ?? 'morning_meditation';
    }

    function todayPanel() {
      return panel({ title: 'Today' }, h('div', { class: 'practices' }, Object.entries(PRACTICES).map(([kind, p]) => {
        const mine = practice.filter((s) => s.kind === kind);
        const now = mine.filter((s) => s.date === today);
        const dates = mine.map((s) => s.date);
        const run = currentStreak(dates, today);
        return h('div', { class: ['practice', now.length > 0 && 'is-done'] }, icon(p.icon, 24),
          h('div', { class: 'practice-text' }, h('h3', null, p.label),
            h('p', { class: 'muted small' }, mine.length ? `Streak ${plural(run, 'day')}, longest ${longestStreak(dates)}` : 'Not logged yet')),
          now.length ? h('div', { class: 'practice-done' }, h('span', { class: 'row-value' }, minutes(total(now))), icon('check', 20), h('span', { class: 'sr-only' }, 'logged today'))
            : button({ label: 'Log', small: true, onClick: () => { log(kind); } }));
      })));
    }

    function practiceLog() {
      return panel({ title: 'Practice log' }, practice.length ? rowList({
        rows: practice, state: ui, key: 'practice', redraw,
        toRow: (s) => ({
          title: PRACTICES[s.kind]?.label ?? s.kind, value: s.minutes ? minutes(s.minutes) : null, badge: s.quality ? badge(QUALITY[s.quality - 1], 'violet') : null,
          meta: [dayName(s.date, today), s.notes && h('span', { class: 'clamp' }, s.notes)],
          onEdit: () => openPracticeForm(repo, practice, { entry: s }), onDelete: () => askDelete(repo, 'meditation_sessions', s, 'this entry'),
        }),
      }) : emptyState({ title: 'No practice logged yet', body: 'Log your morning meditation, evening cleaning or prayer. Minutes are filled in with your usual length.', actionLabel: 'Log practice', onAction: () => { log(nextPractice()); } }));
    }

    function journalPanel() {
      const moods = journal.filter((j) => j.mood).slice(0, TREND).reverse();
      return panel({ title: 'Journal', actions: journal.length ? [{ label: 'Write', icon: 'plus', onClick: () => { openJournalForm(repo); } }] : [] },
        moods.length > 1 && h('div', { class: 'split' }, h('span', { class: 'muted small' }, `Mood, last ${moods.length} entries: ${MOODS[moods.at(-1).mood - 1].toLowerCase()} most recently`),
          sparkline({ values: moods.map((m) => m.mood), width: 140, height: 36, color: 'violet', label: 'Mood from 1 to 5' })),
        journal.length ? rowList({
          rows: journal, state: ui, key: 'journal', redraw,
          toRow: (j) => ({
            title: dayName(j.date, today), badge: j.mood ? badge(MOODS[j.mood - 1], 'violet') : null, meta: j.body && h('span', { class: 'clamp clamp--journal' }, j.body),
            onEdit: () => openJournalForm(repo, j), onDelete: () => askDelete(repo, 'journal_entries', j, 'this entry'),
          }),
        }) : emptyState({ title: 'The journal is empty', body: 'Note what you observed today, or only a mood.', actionLabel: 'Write in journal', onAction: () => { openJournalForm(repo); } }));
    }

    function minutesPanel() {
      const weeks = lastWeeks(today, CHART_WEEKS);
      const values = weeks.map((monday) => total(practice.filter((s) => s.date >= monday && s.date <= addDays(monday, 6))));
      return panel({ title: 'Minutes per week' }, practice.length
        ? barChart({ labels: weeks.map(shortDay), series: [{ name: 'Practice', values, color: 'violet' }], height: 170, unit: 'min', label: `Practice minutes per week, last ${CHART_WEEKS} weeks, by week start` })
        : h('p', { class: 'muted' }, 'Weekly minutes across all three practices appear here.'));
    }

    function consistencyPanel() {
      if (!practice.length) return null;
      const from = lastWeeks(today, HEAT_WEEKS)[0];
      const kinds = (iso) => new Set((byDay.get(iso) ?? []).map((s) => s.kind)).size;
      const recent = days.filter((iso) => iso >= from && iso <= today);
      const both = recent.filter((iso) => ['morning_meditation', 'evening_cleaning'].every((k) => byDay.get(iso).some((s) => s.kind === k))).length;
      const text = `${plural(recent.length, 'day')} with practice in ${HEAT_WEEKS} weeks, ${both} with both morning meditation and evening cleaning.`;
      return panel({ title: 'Consistency' },
        h('div', { class: 'scroll-x' }, heatmap({ todayIso: today, weeks: HEAT_WEEKS, tone: 'violet', months: true, label: text, cell: (iso) => ({ level: [0, 2, 3, 4][kinds(iso)], text: `${kinds(iso)} of 3 practices` }) })),
        heatKey('violet'), h('p', { class: 'muted small' }, text));
    }

    function sleepPanel() {
      const open = () => { openSleepForm(repo, nights); };
      const recent = nights.filter((n) => n.date > addDays(today, -TREND) && n.hours !== null).reverse();
      const rested = recent.filter((n) => Number(n.hours) >= 7).length;
      return panel({ title: 'Sleep', actions: nights.length ? [{ label: 'Log sleep', icon: 'plus', onClick: open }] : [] },
        recent.length > 0 && h('div', { class: 'split' }, stat({ label: `Average, last ${TREND} days`, value: formatNumber(average(recent.map((n) => Number(n.hours))), 1), unit: 'h', note: `${rested} of ${plural(recent.length, 'night')} at 7 h or more` }),
          recent.length > 1 && sparkline({ values: recent.map((n) => n.hours), width: 130, height: 44, color: 'violet', label: 'Hours of sleep', unit: 'h' })),
        nights.length ? rowList({
          rows: nights, state: ui, key: 'nights', step: 3, redraw,
          toRow: (n) => ({
            title: dayName(n.date, today), value: `${formatNumber(n.hours, 2)} h`, badge: withSource(n, n.quality && badge(SLEEP_QUALITY[n.quality - 1])),
            onEdit: () => openSleepForm(repo, nights, n), onDelete: () => askDelete(repo, 'sleep_logs', n, 'this night'),
          }),
        }) : emptyState({ title: 'No nights logged', body: 'Log last night against the day you woke up.', actionLabel: 'Log sleep', onAction: open }));
    }

    function trainerPanel() {
      const open = () => { openTrainerForm(repo, sittings); };
      const month = sittings.filter((s) => s.date >= startOfMonth(today));
      return panel({ title: 'Sittings as a trainer', actions: sittings.length ? [{ label: 'Log sitting', icon: 'plus', onClick: open }] : [] },
        sittings.length > 0 && h('p', { class: 'muted small' }, `This month: ${plural(month.length, 'sitting')}, ${minutes(total(month))}.`),
        sittings.length ? rowList({
          rows: sittings, state: ui, key: 'sittings', step: 3, redraw,
          toRow: (s) => ({
            title: s.with_whom || SITTINGS[s.kind], value: s.minutes ? minutes(s.minutes) : null,
            meta: [`${s.with_whom ? `${SITTINGS[s.kind]}, ` : ''}${s.with_whom ? dayInText(s.date, today) : dayName(s.date, today)}`, s.notes && h('span', { class: 'clamp' }, s.notes)],
            onEdit: () => openTrainerForm(repo, sittings, s), onDelete: () => askDelete(repo, 'trainer_sessions', s, 'this sitting'),
          }),
        }) : emptyState({ title: 'No sittings logged', body: 'Record the individual and group sittings you give.', actionLabel: 'Log sitting', onAction: open }));
    }
  }
}
