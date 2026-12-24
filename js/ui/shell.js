/** App frame: sidebar on a laptop, tab bar on a phone, header with sync state and quick log. */
import { h } from './dom.js';
import { ROUTES } from './routes.js';
import { icon, brandMark } from './components/icon.js';
import { badge } from './components/panel.js';
import { openQuickLog } from './components/quicklog.js';
import { followUpDue, outreachDue } from './applications.js';
import { syncStatus } from './sync-status.js';
import { isUnlocked } from '../core/gate.js';

const SIDEBAR = [['dashboard', 'career'], ['half', 'ebc', 'fitness', 'mind', 'bike'], ['money', 'diet', 'habits'], ['review', 'settings']];
const TABS = ['dashboard', 'career', 'train', 'mind', 'more'];
/** Which tab is lit for a page that has no tab of its own. */
const TAB_OF = { half: 'train', ebc: 'train', fitness: 'train', offer: 'career' };

const wordmark = () => h('a', { class: 'wordmark', href: '#dashboard', 'aria-label': 'Athlete OS, go to today' }, brandMark(26), h('span', { class: 'wordmark-text' }, 'Athlete OS'));

/**
 * @param {HTMLElement} root replaced with the frame
 * @param {{repo: object}} o
 * @returns {{outlet: HTMLElement, setActive: (route: string) => void, destroy: () => void}}
 */
export function createShell(root, { repo }) {
  const link = (name) => h('a', { class: 'nav-link', href: `#${name}`, dataset: { route: name } },
    icon(ROUTES[name].icon), h('span', { class: 'nav-text' }, name === 'ebc' ? 'Everest' : ROUTES[name].title), h('span', { class: 'nav-extra' }));
  const outlet = h('main', { class: 'app-main', id: 'main', tabindex: '-1' });
  const sync = syncStatus();
  const manual = h('a', { class: 'manual-badge', href: '#settings', hidden: true }, badge('Manual unlock', 'violet'));
  const sidebar = h('nav', { class: 'sidebar', 'aria-label': 'All pages' }, wordmark(), SIDEBAR.map((group) => h('div', { class: 'sidebar-group' }, group.map(link))));
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Main' }, TABS.map(link));

  const frame = h('div', { class: 'app' },
    h('a', { class: 'skip-link', href: '#main', on: { click: (e) => { e.preventDefault(); outlet.focus(); } } }, 'Skip to content'),
    sidebar,
    h('header', { class: 'app-header' }, wordmark(),
      h('div', { class: 'app-header-end' }, manual, sync.el,
        h('button', { type: 'button', class: 'btn btn--primary btn--quicklog', on: { click: () => openQuickLog() } }, icon('plus', 20), 'Quick log'))),
    outlet, tabbar,
    h('button', { type: 'button', class: 'fab', 'aria-label': 'Quick log', on: { click: () => openQuickLog() } }, icon('plus', 26)));
  root.replaceChildren(frame);

  /** Locks on sealed pages, follow-ups due on Career, and the manual unlock badge. */
  async function refreshMarks() {
    try {
      const [state, apps, outreach] = await Promise.all([repo.gateState(), repo.list('applications'), repo.list('outreach')]);
      const today = repo.today();
      const due = apps.filter((a) => followUpDue(a, today)).length + outreach.filter((o) => outreachDue(o, today)).length;
      manual.hidden = !state.settings?.manual_unlock;
      for (const a of frame.querySelectorAll('.nav-link')) {
        const goal = ROUTES[a.dataset.route].goal;
        const extra = a.querySelector('.nav-extra');
        const sealed = goal && !isUnlocked(goal, state);
        const content = sealed
          ? [icon('lock', 15), h('span', { class: 'sr-only' }, ', sealed')]
          : a.dataset.route === 'career' && due > 0 ? [h('span', { class: 'nav-count' }, String(due)), h('span', { class: 'sr-only' }, due === 1 ? ' follow-up due' : ' follow-ups due')] : [];
        extra.replaceChildren(...content);
      }
    } catch (err) {
      console.error('Navigation marks did not update', err);
    }
  }
  refreshMarks();
  const unsubscribe = repo.subscribe(['offers', 'settings', 'goals', 'applications', 'outreach'], refreshMarks);
  // A new day can make a follow-up due while the app sits open.
  const onVisible = () => { if (document.visibilityState === 'visible') refreshMarks(); };
  document.addEventListener('visibilitychange', onVisible);

  return {
    outlet,
    setActive(route) {
      const tab = TABS.includes(route) ? route : TAB_OF[route] ?? 'more';
      for (const a of frame.querySelectorAll('.nav-link')) {
        const on = a.closest('.tabbar') ? a.dataset.route === tab : a.dataset.route === route;
        if (on) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      }
    },
    destroy() {
      sync.stop();
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
