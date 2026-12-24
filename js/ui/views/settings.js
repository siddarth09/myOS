/** Settings: account, sync, targets, units, the offer gate, AI reading, and data (CLAUDE.md §7.12). */
import { formData, h, mount } from '../dom.js';
import { button, buildFields, moduleHeader, panel, submitForm, toast } from '../components/index.js';
import { kmToMi, miToKm } from '../../util/format.js';
import { gatePanel } from './settings-gate.js';
import { accountPanel, syncPanel } from './settings-sync.js';
import { dataPanel } from './settings-data.js';
import { healthPanel } from './settings-health.js';
import { viewStyle } from '../live.js';

/** @param {HTMLElement} root @param {{ repo: object, navigate: Function, params?: object }} ctx */
export async function render(root, { repo, navigate, params }) {
  const [settings] = await Promise.all([repo.settings(), viewStyle('settings')]);
  const live = [
    formPanel(repo, 'Targets', targetFields, readTargets),
    formPanel(repo, 'Preferences', preferenceFields, (data) => data),
    await gatePanel(repo, navigate),
    aiPanel(repo),
  ];
  const [targets, preferences, gate, ai] = live;
  const [account, sync, health, data] = [await accountPanel(repo), syncPanel(), healthPanel(params?.health), dataPanel(repo)];
  if (settings) live.forEach((p) => p.update(settings));
  root.append(h('div', { class: 'stack stack--lg settings' },
    moduleHeader({ title: 'Settings' }),
    h('div', { class: 'settings-grid' }, h('div', { class: 'settings-col' }, sync.el, health.el, targets.el, data.el),
      h('div', { class: 'settings-col' }, gate.el, preferences.el, ai.el, account.el))));

  const off = repo.subscribe(['settings', 'offers', 'goals', 'gate_events'], async () => {
    const next = await repo.settings();
    if (next) live.forEach((p) => p.update(next));
  });
  return () => { off(); sync.stop(); health.stop(); };
}

/** A form that saves only what changed, and is never redrawn over unsaved typing. */
function formPanel(repo, title, fieldsFor, read) {
  const form = h('form', { class: 'form-grid' });
  const submit = button({ label: `Save ${title.toLowerCase()}`, type: 'submit', kind: 'primary' });
  const status = h('span', { class: 'muted small', role: 'status' });
  const foot = h('div', { class: 'cluster span-2' }, submit, status);
  let shown = {};
  let current;
  let drawn;
  const dirty = () => JSON.stringify(formData(form)) !== JSON.stringify(shown);
  const sync = () => { submit.disabled = !dirty(); };
  form.addEventListener('input', () => { status.textContent = ''; sync(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const saved = await submitForm(form, submit, async (data) => {
      const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => v !== shown[k]));
      await repo.updateSettings(read(changed, current));
      shown = data;
    });
    if (saved) {
      status.textContent = 'Saved';
      update(await repo.settings());
    }
    sync();
  });
  function update(settings) {
    const key = JSON.stringify(fieldsFor(settings));
    if (key === drawn || (form.isConnected && form.elements.length > 1 && dirty())) return;
    drawn = key;
    current = settings;
    const focused = form.contains(document.activeElement) ? document.activeElement.name : null;
    mount(form, buildFields(fieldsFor(settings)), foot);
    shown = formData(form);
    sync();
    if (focused) form.elements[focused]?.focus({ preventScroll: true });
  }
  return { el: panel({ title }, form), update };
}

const round1 = (n) => Math.round(n * 10) / 10;

function targetFields(s) {
  const mi = s.units === 'mi';
  const distance = (km) => round1(mi ? kmToMi(Number(km)) : Number(km));
  const whole = { type: 'number', min: 0, step: 1, inputmode: 'numeric', required: true };
  return [
    { ...whole, name: 'weekly_app_target', label: 'Applications a week', value: s.weekly_app_target },
    { ...whole, name: 'weekly_outreach_target', label: 'Outreach a week', value: s.weekly_outreach_target },
    { ...whole, name: 'protein_target_g', label: 'Protein a day', suffix: 'g', value: s.protein_target_g },
    { ...whole, name: 'water_target_ml', label: 'Water a day', suffix: 'ml', value: s.water_target_ml },
    { name: 'base_weekly_km', label: 'Running a week now', type: 'number', min: 0, step: 0.1, required: true, suffix: mi ? 'mi' : 'km', value: distance(s.base_weekly_km), hint: 'New training plans build from here.' },
    { name: 'long_run_km', label: 'Longest recent run', type: 'number', min: 0, step: 0.1, required: true, suffix: mi ? 'mi' : 'km', value: distance(s.long_run_km) },
  ];
}

function readTargets(changed, settings) {
  const out = { ...changed };
  for (const key of ['base_weekly_km', 'long_run_km']) {
    if (key in out && settings.units === 'mi') out[key] = Math.round(miToKm(out[key]) * 100) / 100;
  }
  return out;
}

function preferenceFields(s) {
  const zones = Intl.supportedValuesOf?.('timeZone') ?? [];
  const all = zones.includes(s.timezone) ? zones : [s.timezone, ...zones];
  return [
    { name: 'display_name', label: 'Your name', value: s.display_name, maxlength: 60 },
    { name: 'units', label: 'Distance', type: 'select', value: s.units, options: [{ value: 'km', label: 'Kilometers' }, { value: 'mi', label: 'Miles' }] },
    { name: 'timezone', label: 'Timezone', type: 'select', value: s.timezone, wide: true, options: all.map((z) => ({ value: z, label: z.replaceAll('_', ' ') })), hint: 'Decides when a new day starts for habits, scores and streaks.' },
  ];
}

function aiPanel(repo) {
  const [label] = buildFields([{
    name: 'ai_extraction', type: 'checkbox', label: 'Read offer letters with AI',
    hint: 'Sends the letter to Anthropic through your Supabase function. It also reads pictures. Needs the extract-offer function and its API key; see the README.',
  }]);
  const input = label.control;
  input.addEventListener('change', async () => {
    try {
      await repo.updateSettings({ ai_extraction: input.checked });
      toast(input.checked ? 'Letters will be read with AI when you are online.' : 'Letters will be read on this device only.', { kind: 'ok' });
    } catch (err) {
      input.checked = !input.checked;
      toast(err.message, { kind: 'error' });
    }
  });
  return { el: panel({ title: 'Reading letters' }, label), update: (s) => { input.checked = Boolean(s.ai_extraction); } };
}
