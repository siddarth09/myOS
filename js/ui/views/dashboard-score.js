/** The daily score, taken apart: what counted, how much, and what would add the most. */
import { h } from '../dom.js';
import { button, openModal, progressBar } from '../components/index.js';
import { formatNumber } from '../../util/format.js';

const PARTS = {
  habits: { title: 'Habits', route: 'habits', full: 'Full when every habit scheduled today is done' },
  training: { title: 'Training', route: 'train', full: 'Full when the planned session is done, and on rest days' },
  career: { title: 'Career', route: 'career', full: "Full when applications and outreach keep pace with this week's targets" },
  mind: { title: 'Mind', route: 'mind', full: 'Full when morning meditation and evening cleaning are both logged' },
  nutrition: { title: 'Nutrition', route: 'diet', full: 'Full when protein and water both reach their targets' },
};

/** Points each active part can add once the weights are spread over what is active. */
function possible(breakdown) {
  const total = Object.values(breakdown).reduce((sum, p) => sum + (p.active ? p.weight : 0), 0);
  return (part) => (total ? (100 * part.weight) / total : 0);
}

/** One line on what would raise the score most, or null when it is full. */
export function biggestGain(breakdown) {
  const max = possible(breakdown);
  const [best] = Object.entries(breakdown).filter(([, p]) => p.active)
    .map(([key, p]) => ({ key, left: max(p) - p.points })).sort((a, b) => b.left - a.left);
  if (!best || best.left < 1) return null;
  return `${PARTS[best.key].title} can still add ${Math.round(best.left)} points.`;
}

/**
 * @param {{score: number, breakdown: object}} result
 * @param {{sealed: boolean, hired: boolean, navigate: Function}} o
 */
export function openBreakdown({ score, breakdown }, { sealed, hired, navigate }) {
  const max = possible(breakdown);
  const active = Object.entries(PARTS).filter(([key]) => breakdown[key]?.active);
  const idle = Object.entries(PARTS).filter(([key]) => !breakdown[key]?.active);
  const names = idle.map(([, p]) => p.title.toLowerCase());
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  let why = null;
  if (idle.length) {
    const reasons = [];
    if (sealed) reasons.push('Sealed goals join the score when your offer opens them.');
    if (hired && idle.some(([key]) => key === 'career')) reasons.push('Career stops counting once an offer is confirmed.');
    why = `Not counted today: ${list}. ${reasons.join(' ')} The rest is scaled up so 100 is always reachable.`;
  }
  const modal = openModal({
    title: "Today's score",
    body: h('div', { class: 'stack stack--lg' },
      h('p', { class: 'score-total' }, h('span', { class: 'score-total-value' }, String(score)), h('span', { class: 'muted' }, ' of 100')),
      active.map(([key, part]) => {
        const row = breakdown[key];
        const points = `${formatNumber(row.points, 1)} of ${formatNumber(max(row), 1)} points`;
        return h('div', { class: 'score-part' },
          progressBar({ value: row.fraction * 100, color: key === 'mind' ? 'violet' : 'cyan', label: part.title, valueText: points, showLabel: true }),
          h('div', { class: 'split' }, h('p', { class: 'muted small score-part-rule' }, `${part.full}.`),
            button({ label: `Open ${part.title.toLowerCase()}`, small: true, onClick: () => { modal.close(); navigate(part.route); } })));
      }),
      why && h('p', { class: 'muted small' }, why)),
  });
}
