/** Shown until js/config.js has the Supabase URL and key. */
import { h } from '../dom.js';
import { brandMark } from '../components/icon.js';

export async function render(root) {
  const code = (text) => h('code', null, text);
  root.append(h('div', { class: 'gatehouse-inner gatehouse-inner--wide stack' },
    h('span', { class: 'wordmark' }, brandMark(30), 'Athlete OS'),
    h('h1', null, 'Connect your database'),
    h('p', { class: 'muted' }, 'Athlete OS keeps your data in your own Supabase project. Two values in one file connect them.'),
    h('ol', { class: 'setup-steps' },
      h('li', null, 'Create a free project at ', h('a', { href: 'https://supabase.com/dashboard', target: '_blank', rel: 'noopener' }, 'supabase.com/dashboard'), '.'),
      h('li', null, 'Select Connect at the top of the project and copy the project URL and the publishable key.'),
      h('li', null, 'Paste them into ', code('PROJECT_URL'), ' and ', code('PROJECT_ANON_KEY'), ' in ', code('js/config.js'), '. Both are public by design. Never paste a secret key.'),
      h('li', null, 'Run ', code('supabase link'), ' and ', code('supabase db push --remote'), ' to create the tables.'),
      h('li', null, 'Push to GitHub and reload this page.')),
    h('p', { class: 'muted small' }, 'README.md has each step in full, including sign-in and the phone install.')));
}
