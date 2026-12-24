/** Phone hub for everything without a tab of its own. */
import { h, mount } from '../dom.js';
import { icon } from '../components/icon.js';
import { moduleHeader } from '../components/panel.js';
import { isUnlocked } from '../../core/gate.js';
import { ROUTES } from '../routes.js';
import { onInstallable, promptInstall } from '../pwa.js';

const LINKS = [
  ['money', 'Transactions, budgets and savings'],
  ['diet', 'Meals, protein and water'],
  ['habits', 'Daily checks and streaks'],
  ['bike', 'Research, shortlist and buy'],
  ['review', 'Score, wins, misses and next week'],
  ['settings', 'Account, sync, targets and the offer gate'],
];

export async function render(root, { repo }) {
  const list = h('div', { class: 'hub-list' });
  const install = h('button', { type: 'button', class: 'hub-link', hidden: true, on: { click: promptInstall } },
    icon('download', 26), h('span', { class: 'row-main' }, h('span', { class: 'hub-title' }, 'Install app'), h('span', { class: 'row-meta' }, 'Open Athlete OS from your home screen')));
  root.append(moduleHeader({ title: 'More' }), h('div', null, list, install));

  async function draw() {
    const state = await repo.gateState();
    mount(list, LINKS.map(([route, about]) => {
      const { goal, title, icon: name } = ROUTES[route];
      const sealed = goal && !isUnlocked(goal, state);
      return h('a', { class: 'hub-link', href: `#${route}` }, icon(sealed ? 'lock' : name, 26),
        h('span', { class: 'row-main' }, h('span', { class: 'hub-title' }, title), h('span', { class: 'row-meta' }, sealed ? 'Unlocks with your offer.' : about)),
        icon('right', 20));
    }));
  }
  await draw();
  const stops = [
    repo.subscribe(['goals', 'offers', 'settings'], () => { draw().catch(console.error); }),
    onInstallable((can) => { install.hidden = !can; }),
  ];
  return () => stops.forEach((stop) => stop());
}
