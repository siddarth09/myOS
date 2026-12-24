/**
 * The Offer Gate flow (CLAUDE.md §5.3): drop a letter, read it, check the details, confirm.
 * Nothing opens before "Confirm offer". The draft outlives navigation and a reload of the tab.
 */
import { h, mount } from '../dom.js';
import { button, icon, toast } from '../components/index.js';
import { isUnlocked } from '../../core/gate.js';
import { uuid } from '../../util/id.js';
import { addDays } from '../../util/dates.js';
import { GOAL_ROUTES } from '../routes.js';
import { ACCEPT, checkFile, readLetter } from './offer-drop-read.js';
import { confirmForm, matchApplication } from './offer-drop-form.js';
import { createPlans, renderConfirmed, renderUnlocked } from './offer-drop-done.js';
import { inPlay } from '../applications.js';
import { planSummary } from '../training-plans.js';
import { viewStyle } from './career-style.js';

const STORE = 'athlete-os-offer-draft';
/** @type {{ userId: string, offerId: string, file?: File, kind?: string, letter?: object, reading?: object, values: object, checked: string[] } | null} */
let draft = null;

function keepDraft() {
  try {
    const { file, ...plain } = draft;
    sessionStorage.setItem(STORE, JSON.stringify(plain));
  } catch { /* private mode: the draft still lives in memory */ }
}

export function clearOfferDraft() {
  draft = null;
  try { sessionStorage.removeItem(STORE); } catch { /* nothing was stored */ }
}

/** Give up on a letter that was never confirmed: it must not stay behind in the account. */
export async function discardOfferDraft(repo) {
  if (!draft) restoreDraft((await repo.settings())?.user_id);
  const path = draft?.letter?.path;
  clearOfferDraft();
  if (path) await repo.discardOfferFile(path);
}

function restoreDraft(userId) {
  if (!draft) {
    try { draft = JSON.parse(sessionStorage.getItem(STORE)); } catch { draft = null; }
  }
  if (draft?.userId !== userId) draft = null;
}

/** @param {HTMLElement} root @param {{ params: { application?: string }, repo: object, navigate: Function }} ctx */
export async function render(root, { params, repo, navigate }) {
  const [state] = await Promise.all([repo.gateState(), viewStyle('offer-drop')]);
  const view = h('div', { class: 'stack stack--lg offer' });
  const ctx = { view, root, repo, navigate, params, phase: null, turn: 0, urls: [], off: [], left: false };
  const userId = state.settings?.user_id;
  restoreDraft(userId);
  ctx.newDraft = () => { draft = { userId, offerId: uuid(), values: { currency: 'USD', salary_period: 'year' }, checked: [] }; };

  // A letter that misses the drop zone must not replace the page with the PDF.
  const onDrag = (e) => { if ([...(e.dataTransfer?.types ?? [])].includes('Files')) { e.preventDefault(); view.classList.toggle('is-dragging', ctx.phase === 'choose'); } };
  const onLeave = (e) => { if (!e.relatedTarget) view.classList.remove('is-dragging'); };
  const onDrop = (e) => {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    view.classList.remove('is-dragging');
    if (ctx.phase === 'choose') take(ctx, e.dataTransfer.files);
  };
  for (const [type, fn] of [['dragover', onDrag], ['dragleave', onLeave], ['drop', onDrop]]) {
    window.addEventListener(type, fn);
    ctx.off.push(() => window.removeEventListener(type, fn));
  }
  // Confirmed or revoked on another device while this page is open. A form in progress is left alone.
  ctx.off.push(repo.subscribe(['offers'], async () => {
    if (!['choose', 'confirmed'].includes(ctx.phase)) return;
    const { offer } = await repo.gateState();
    if (JSON.stringify(facts(offer)) !== ctx.shown) await start(ctx);
  }));

  root.append(view);
  await start(ctx);
  return () => {
    ctx.left = true;
    ctx.turn++;
    ctx.off.forEach((fn) => fn());
    ctx.urls.forEach((url) => URL.revokeObjectURL(url));
  };
}

const facts = (offer) => offer && [offer.id, offer.company, offer.role, offer.start_date, offer.salary_amount, offer.salary_period, offer.currency, offer.letter_path, offer.notes];

async function start(ctx) {
  const { offer } = await ctx.repo.gateState();
  if (ctx.left) return;
  ctx.shown = JSON.stringify(facts(offer));
  if (offer) {
    ctx.phase = 'confirmed';
    await renderConfirmed(ctx, offer);
  } else if (draft?.letter || draft?.byHand) await showForm(ctx);
  else choose(ctx);
}

const heading = (title, text) => h('header', null, h('h1', { tabindex: '-1' }, title), h('p', { class: 'muted offer-lead' }, text));

function focusHeading({ view, left }) {
  if (left) return;
  window.scrollTo(0, 0);
  view.querySelector('h1')?.focus({ preventScroll: true });
}

function choose(ctx, problem) {
  ctx.phase = 'choose';
  const input = h('input', { type: 'file', accept: ACCEPT, class: 'sr-only', 'aria-label': 'Offer letter file', tabindex: '-1', on: { change: () => { if (input.files.length) take(ctx, input.files); } } });
  mount(ctx.view,
    heading('Drop your offer letter', 'The app reads the details, you check them, and your goals open. Nothing changes until you confirm.'),
    h('div', { class: 'drop-zone' },
      h('span', { class: 'drop-mark' }, icon('upload', 34)),
      h('p', { class: 'drop-title' }, h('span', { class: 'drop-idle' }, 'Drop the letter here'), h('span', { class: 'drop-active' }, 'Let go to read it')),
      h('p', { class: 'muted small' }, 'PDF, PNG or JPG, up to 15 MB. It is stored privately in your account.'),
      button({ label: 'Choose file', kind: 'violet', icon: 'offer', onClick: () => { input.click(); } }), input,
      problem && h('p', { class: 'form-error drop-error', role: 'alert' }, problem)),
    h('div', { class: 'split offer-by-hand' }, h('p', { class: 'muted' }, 'No file yet, or it arrived as an email?'),
      button({ label: 'Enter details by hand', onClick: () => byHand(ctx) })));
}

async function byHand(ctx) {
  if (!draft) ctx.newDraft();
  draft.byHand = true;
  await showForm(ctx);
  focusHeading(ctx);
}

/** Check, keep and read a letter. */
async function take(ctx, files) {
  if (files.length > 1) { choose(ctx, 'Drop one file at a time. Pick the offer letter itself.'); return; }
  const [file] = files;
  const turn = ++ctx.turn;
  let kind;
  try {
    kind = await checkFile(file);
  } catch (err) {
    if (turn === ctx.turn) choose(ctx, err.message);
    return;
  }
  if (turn !== ctx.turn) return;
  if (!draft) ctx.newDraft();
  const replaced = draft.letter?.path;
  Object.assign(draft, { file, kind, letter: { name: file.name || 'Offer letter', path: null }, saveProblem: null });
  try {
    draft.letter.path = (await ctx.repo.saveOfferFile(draft.offerId, file)).path;
    if (replaced && replaced !== draft.letter.path) await ctx.repo.discardOfferFile(replaced);
  } catch (err) {
    draft.saveProblem = `The letter itself was not saved: ${err.message || 'this device refused it.'} You can still confirm the offer and attach the letter later.`;
  }
  await read(ctx);
}

async function read(ctx) {
  const turn = ++ctx.turn;
  ctx.phase = 'reading';
  const step = h('p', { class: 'muted', role: 'status' }, 'Reading the letter.');
  mount(ctx.view, heading('Reading your letter', draft.letter.name),
    h('div', { class: 'offer-reading' }, h('div', { class: 'offer-scan', 'aria-hidden': 'true' }, icon('offer', 40)), step,
      button({ label: 'Type the details instead', onClick: async () => { ctx.turn++; keepDraft(); await showForm(ctx); focusHeading(ctx); } })));
  focusHeading(ctx);
  const [settings, companies] = await Promise.all([ctx.repo.settings(), ctx.repo.list('companies')]);
  const reading = await readLetter({
    repo: ctx.repo, file: draft.file, kind: draft.kind, offerId: draft.offerId, path: draft.letter.path,
    ai: Boolean(settings?.ai_extraction), knownCompanies: companies.map((c) => c.name), onStep: (text) => { step.textContent = text; },
  });
  if (turn !== ctx.turn) return;
  draft.reading = reading;
  for (const [name, { value }] of Object.entries(reading.fields ?? {})) {
    if (value !== null && !draft.checked.includes(name)) draft.values[name] = value; // typed values win over read ones
  }
  keepDraft();
  await showForm(ctx);
  focusHeading(ctx);
}

async function showForm(ctx) {
  const { repo, params } = ctx;
  const [state, rows, companies] = await Promise.all([repo.gateState(), repo.list('applications', { orderBy: 'applied_on', desc: true }), repo.list('companies', { orderBy: 'name' })]);
  const names = new Map(companies.map((c) => [c.id, c.name]));
  const applications = rows.map((a) => ({ ...a, company: names.get(a.company_id) ?? 'No company' }));
  const { values } = draft;
  if (!draft.pickedByHand) {
    const asked = applications.find((a) => a.id === params.application);
    if (asked && !values.company) Object.assign(values, { company: names.get(asked.company_id) ?? '', role: values.role ?? asked.role });
    values.application_id = matchApplication(applications, values.company, values.role)?.id ?? null;
  }
  const letterUrl = draft.letter?.path ? await repo.offerFileUrl(draft.letter.path).catch(() => null) : null;
  if (letterUrl) ctx.urls.push(letterUrl);
  if (ctx.left) return;
  ctx.phase = 'form';
  keepDraft();
  mount(ctx.view,
    heading('Confirm your offer', draft.letter ? 'Compare each detail with the letter. Your goals open when you confirm.' : 'Type what the offer says. Your goals open when you confirm.'),
    confirmForm({
      draft, applications, companies, letterUrl, sealed: sealedGoals(state),
      onChange: (next, { touched, pickedByHand }) => {
        if (!draft) return;
        if (!draft.checked.includes(touched)) draft.checked.push(touched);
        Object.assign(draft, { values: next, pickedByHand });
        keepDraft();
      },
      onRetry: draft.file && (() => read(ctx)),
      onStartOver: async () => {
        await discardOfferDraft(repo).catch((err) => toast(`The old letter was not deleted: ${err.message}`, { kind: 'error' }));
        choose(ctx);
        focusHeading(ctx);
      },
      onConfirm: (columns, applicationId) => confirm(ctx, columns, applicationId),
    }));
}

const ORDER = Object.keys(GOAL_ROUTES);
const sealedGoals = (state) => state.goals.filter((g) => !isUnlocked(g.key, state)).sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));

/** Anything thrown here is shown in the form, which keeps its input. */
async function confirm(ctx, columns, applicationId) {
  const { repo } = ctx;
  const [before, plans, applications] = await Promise.all([repo.gateState(), planSummary(repo), repo.list('applications')]);
  if (before.offer) throw new Error(`An offer from ${before.offer.company ?? 'another company'} is already confirmed. Open this page again to see it.`);
  const { reading, letter, offerId } = draft;
  const offer = {
    id: offerId, ...columns, letter_path: letter?.path ?? null, extraction_method: reading?.method ?? 'manual',
    extracted: reading?.fields ? { file_name: letter?.name, ...reading.fields } : null,
  };
  await repo.confirmOffer({ offer, applicationId });
  // The gate is open from here on. Plans are a separate step that can be repeated.
  ctx.phase = 'done';
  clearOfferDraft();
  const planned = await createPlans(repo, addDays(repo.today(), 1));
  if (ctx.left) {
    toast(planned.error ? 'Offer confirmed. Training plans still need creating: open the offer page.' : 'Offer confirmed. Your goals are open.', { kind: planned.error ? 'warn' : 'ok' });
    return;
  }
  await renderUnlocked(ctx, {
    offer, opened: sealedGoals(before), planned, name: before.settings?.display_name,
    othersInPlay: applications.filter((a) => inPlay(a) && a.id !== applicationId).length,
    hadPlans: plans.halfExists || plans.ebcExists,
  });
}
