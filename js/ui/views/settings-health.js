/** Settings: connect Hevy and Google Health. Keys go to the server once and are never shown again. */
import { h, mount } from '../dom.js';
import { badge, button, buildFields, openModal, panel, submitForm, toast } from '../components/index.js';
import { connectHevy, disconnectHealth, healthStatus, onHealth, startGoogle, syncHealth } from '../../db/health.js';

const NAMES = { hevy: 'Hevy', google_health: 'Google Health' };
const BRINGS = {
  hevy: 'Gym workouts with every set, and body measurements.',
  google_health: 'Activities, sleep, weight, resting heart rate and daily steps.',
};
const PARTS = { activity: 'activity', sleep: 'sleep', body: 'health metrics' };
/** What the function reports after Google's screens. */
const RESULTS = {
  google_connected: 'Google Health is connected. The last 90 days are coming in now.',
  google_denied: 'Google Health was not connected, because access was not given. Start again and choose Continue on Google\'s screens.',
  google_expired: 'That took longer than 10 minutes, so the link expired. Start again.',
  google_failed: 'Google Health did not connect. Check the client ID, secret and redirect URI, then start again.',
};

const stamp = (iso) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
const steps = (...items) => h('ol', { class: 'health-steps' }, items.map((item) => h('li', null, item)));
const live = (p) => p.status === 'connected' || p.status === 'error';

/** @param {string} [result] how a trip to Google ended, from the address @returns {{ el: HTMLElement, stop: () => void }} */
export function healthPanel(result) {
  const notice = h('p', { class: 'health-notice', role: 'status', hidden: true });
  const hevy = providerBlock('hevy', hevySetup());
  const google = providerBlock('google_health', googleSetup());
  const now = button({ label: 'Sync health data', kind: 'primary', icon: 'sync', busyLabel: 'Syncing…', onClick: () => syncHealth({ force: true }) });
  const check = button({ label: 'Check again', busyLabel: 'Checking…', onClick: () => healthStatus() });
  const line = h('p', { class: 'muted small', role: 'status' });
  const blocks = h('div', { class: 'health-list' }, hevy.el, google.el);

  if (RESULTS[result]) {
    notice.textContent = RESULTS[result];
    notice.hidden = false;
    // A reload should not report it again.
    history.replaceState(history.state, '', `${location.pathname}${location.search}#settings`);
  }
  const stop = onHealth((state) => {
    const { providers, known, unreachable, syncing, error } = state;
    const some = Object.values(providers).some(live);
    hevy.update(state);
    google.update(state);
    blocks.hidden = unreachable && !known;
    now.hidden = !some;
    check.hidden = !unreachable || some;
    line.textContent = syncing ? 'Syncing health data. A first import can take a few minutes.'
      : error ?? (unreachable ? (known ? 'The sync service did not answer. What is already imported stays, and the next sync tries again.'
        : 'Not set up yet. Your Supabase project needs the health-sync function: see docs/HEALTH.md.')
        : some ? 'Syncs when you open the app, at most once an hour.' : 'Connect one or both, and entries arrive by themselves.');
  });
  if (result === 'google_connected') syncHealth({ force: true });
  else healthStatus();
  return { el: panel({ title: 'Health connections', class: 'health' }, notice, line, blocks, h('div', { class: 'btn-row' }, now, check)), stop };
}

function providerBlock(provider, setup) {
  const name = NAMES[provider];
  const tag = h('span');
  const detail = h('p', { class: 'small' });
  const end = button({ label: `Disconnect ${name}`, onClick: () => { openDisconnect(provider); } });
  const actions = h('div', { class: 'btn-row' }, setup.again, end);
  return {
    el: h('section', { class: 'health-item stack stack--sm', 'data-provider': provider },
      h('div', { class: 'split' }, h('h3', null, name), tag), h('p', { class: 'muted small' }, BRINGS[provider]), detail, actions, setup.el),
    update(state) {
      const p = state.providers[provider];
      const on = live(p);
      mount(tag, p.status === 'error' ? badge('Needs attention', 'warn') : on ? badge('Connected', 'ok') : badge('Not connected'));
      const missing = (p.missing ?? []).map((key) => PARTS[key]);
      detail.textContent = [
        p.last_error,
        missing.length > 0 && `Google did not get permission for ${new Intl.ListFormat('en').format(missing)}. Connect again and tick every box.`,
        on && (p.last_synced_at ? `Last synced ${stamp(p.last_synced_at)}.` : 'Not synced yet.'),
      ].filter(Boolean).join(' ');
      detail.hidden = !detail.textContent;
      detail.classList.toggle('is-problem', Boolean(p.last_error || missing.length));
      end.hidden = !on;
      setup.update(state, p);
      actions.hidden = [...actions.children].every((b) => b.hidden);
    },
  };
}

/** A form that sends its values once and empties itself. */
function secretForm(fields, label, onSubmit) {
  const submit = button({ label, type: 'submit', kind: 'primary' });
  const form = h('form', { class: 'stack stack--sm', autocomplete: 'off' }, buildFields(fields), h('div', { class: 'btn-row' }, submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!submit.disabled && await submitForm(form, submit, onSubmit)) form.reset();
  });
  return form;
}

const secret = { type: 'password', required: true, autocomplete: 'off' };

function hevySetup() {
  const title = h('span');
  const el = h('details', null, h('summary', null, title), h('div', { class: 'stack' },
    steps(
      ['Hevy shares data only with Hevy Pro accounts. Check that yours is Pro.'],
      ['On a computer, open ', link('https://hevy.com/settings?developer', 'hevy.com/settings?developer'), ' and sign in.'],
      ['Generate an API key, copy it and paste it here.'],
    ),
    secretForm([{ ...secret, name: 'api_key', label: 'Hevy API key', hint: 'Kept on the server. It is not shown again.' }], 'Connect Hevy', async (data) => {
      await connectHevy(data.api_key);
      el.open = false;
      toast('Hevy connected. Your workouts are coming in.', { kind: 'ok' });
      syncHealth({ force: true });
    })));
  return {
    el, again: null,
    update(_, p) { title.textContent = live(p) ? 'Use another key' : 'Set up Hevy'; },
  };
}

function googleSetup() {
  const uri = h('code', { class: 'health-uri' });
  const title = h('span');
  const go = async (credentials) => { location.assign(await startGoogle(credentials)); };
  const again = button({
    label: 'Connect again', kind: 'primary', busyLabel: 'Opening Google…',
    onClick: async () => {
      try { await go(); } catch (err) { toast(err.message, { kind: 'error' }); }
    },
  });
  const copy = button({
    label: 'Copy redirect URI', small: true,
    onClick: async () => {
      try {
        await navigator.clipboard.writeText(uri.textContent);
        toast('Redirect URI copied.', { kind: 'ok' });
      } catch {
        getSelection().selectAllChildren(uri);
        toast('Copying is blocked here. The address is selected: copy it yourself.');
      }
    },
  });
  const el = h('details', null, h('summary', null, title), h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'About 10 minutes, once. Use a computer and your personal Google account, the one the Google Health app uses.'),
    steps(
      ['Open ', link('https://console.cloud.google.com/projectcreate', 'Google Cloud, new project'), ', name it Athlete OS and create it.'],
      ['Open the ', link('https://console.developers.google.com/apis/library/health.googleapis.com', 'Google Health API'), ' page with that project selected and choose Enable.'],
      ['Open ', link('https://console.cloud.google.com/auth/overview', 'Google Auth Platform'), ' and choose Get started. App name Athlete OS, your email, audience External.'],
      ['Under ', link('https://console.developers.google.com/auth/scopes', 'Data access'), ', add the three Google Health scopes ending in activity_and_fitness.readonly, sleep.readonly and health_metrics_and_measurements.readonly.'],
      ['Under ', link('https://console.developers.google.com/auth/audience', 'Audience'), ', choose Publish app. If it stays in Testing, Google ends the connection every 7 days.'],
      ['Under ', link('https://console.developers.google.com/apis/credentials', 'Credentials'), ', create an OAuth client ID of type Web application with this authorized redirect URI:', h('span', { class: 'health-copy' }, uri, copy)],
      ['Paste the client ID and secret here, then continue to Google. It warns that the app is not verified. It is your own app: choose Advanced, then Go to Athlete OS, and tick every box.'],
    ),
    secretForm([
      { name: 'client_id', label: 'Client ID', required: true, autocomplete: 'off', hint: 'Ends in .apps.googleusercontent.com' },
      { ...secret, name: 'client_secret', label: 'Client secret', hint: 'Kept on the server. It is not shown again.' },
    ], 'Continue to Google', (data) => go({ clientId: data.client_id, clientSecret: data.client_secret }))));
  return {
    el, again,
    update(state, p) {
      uri.textContent = state.redirect_uri;
      again.hidden = !p.has_client || (p.status === 'connected' && !p.missing?.length);
      again.lastChild.textContent = live(p) ? 'Connect again' : 'Continue to Google';
      title.textContent = p.has_client ? 'Use another Google client' : 'Set up Google Health';
    },
  };
}

function openDisconnect(provider) {
  const name = NAMES[provider];
  const run = (removeData) => async () => {
    try {
      await disconnectHealth(provider, { removeData });
      modal.close();
      toast(removeData ? `${name} disconnected and its entries removed.` : `${name} disconnected. Its entries stay.`, { kind: 'ok' });
    } catch (err) {
      toast(err.message, { kind: 'error' });
    }
  };
  const modal = openModal({
    title: `Disconnect ${name}?`,
    body: h('div', { class: 'stack' }, h('p', null, `Nothing new comes in from ${name}, and the stored key is deleted.`),
      h('p', { class: 'muted' }, 'Entries already imported can stay, or go from every device, including ones you edited. Entries you logged yourself always stay.')),
    actions: [
      button({ label: 'Remove entries', kind: 'danger', busyLabel: 'Removing…', onClick: run(true) }),
      button({ label: 'Keep entries', kind: 'primary', busyLabel: 'Disconnecting…', onClick: run(false) }),
    ],
  });
}
