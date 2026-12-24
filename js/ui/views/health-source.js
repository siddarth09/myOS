/** Says where an imported entry came from. Entries typed in the app carry no label. */
import { h } from '../dom.js';
import { badge } from '../components/index.js';

const SOURCES = { hevy: 'Hevy', google_health: 'Google Health' };

/** The row's own badge with the source beside it. @param {{ source?: string }} row @param {Node|false|null|0|undefined} [own] */
export function withSource(row, own) {
  const source = SOURCES[row.source];
  if (!source) return own || null;
  return h('span', { class: 'cluster' }, own || null, badge(source));
}
