/** The three prompts. One form element lives as long as the page, so a sync never touches half-typed text. */
import { h, field, formData } from '../dom.js';
import { button, submitForm, toast } from '../components/index.js';

const PROMPTS = [
  { name: 'wins', label: 'Wins', hint: 'What went well, and what made it work?' },
  { name: 'misses', label: 'Misses', hint: 'What slipped, and what got in the way?' },
  { name: 'next_week', label: 'Next week', hint: 'One or two things that matter most. You see this on Today all week.' },
];
const COLUMNS = PROMPTS.map((p) => p.name);

/**
 * @param {{repo: object, week: string, onSaved?: () => void}} o
 * @returns {{el: HTMLFormElement, sync: (review: object|null, score: number) => void, reset: () => void, leave: () => void}}
 */
export function reviewForm({ repo, week, onSaved }) {
  let saved = {};
  let done = false;
  let score = null;
  let saving = Promise.resolve();
  const status = h('p', { class: 'muted small', role: 'status' });
  const submit = button({ label: 'Complete review', kind: 'primary', type: 'submit' });
  const el = h('form', { class: 'stack' }, PROMPTS.map((p) => field({ ...p, type: 'textarea', rows: 3 })), h('div', { class: 'cluster' }, submit, status));
  const setLabel = () => { submit.querySelector('span').textContent = done ? 'Save changes' : 'Complete review'; };
  const values = () => { const data = formData(el); return Object.fromEntries(COLUMNS.map((c) => [c, data[c] ?? null])); };
  const dirty = () => { const now = values(); return COLUMNS.some((c) => (now[c] ?? '') !== (saved[c] ?? '')); };

  /** Text is kept as a draft when a field is left. Finished reviews change only with the button. */
  function saveDraft() {
    if (done || !dirty()) return;
    const data = values();
    saved = data;
    saving = repo.upsertByDate('weekly_reviews', { week_start: week, ...data })
      .then(() => { status.textContent = 'Draft saved.'; }, (err) => { saved = {}; status.textContent = `Draft not saved: ${err.message}`; });
  }
  el.addEventListener('change', saveDraft);
  el.addEventListener('input', () => { status.textContent = done ? 'Not saved yet.' : ''; });
  // Closing the app on a phone does not always leave the field first.
  const onHide = () => { if (document.visibilityState === 'hidden') saveDraft(); };
  document.addEventListener('visibilitychange', onHide);

  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const first = !done;
    const ok = await submitForm(el, submit, async () => {
      const data = values();
      if (!COLUMNS.some((c) => data[c])) throw new Error('Write at least one line first.');
      await saving;
      // The review itself is worth 5 points (core/score.js).
      await repo.upsertByDate('weekly_reviews', { week_start: week, ...data, ...(first && { completed_at: new Date().toISOString(), score: Math.min(100, (score ?? 0) + 5) }) });
      saved = data;
      done = true;
    });
    if (!ok) return;
    setLabel();
    status.textContent = '';
    toast(first ? 'Week reviewed.' : 'Review updated.', { kind: 'ok' });
    onSaved?.();
  });

  return {
    el,
    /** Take in the stored review unless there is unsaved typing here. */
    sync(review, currentScore) {
      if (!dirty()) {
        saved = Object.fromEntries(COLUMNS.map((c) => [c, review?.[c] ?? null]));
        for (const c of COLUMNS) if (el.elements[c].value.trim() !== (saved[c] ?? '')) el.elements[c].value = saved[c] ?? '';
      }
      done = Boolean(review?.completed_at);
      score = currentScore;
      setLabel();
    },
    reset() { el.reset(); saved = {}; done = false; status.textContent = ''; setLabel(); },
    leave() { saveDraft(); document.removeEventListener('visibilitychange', onHide); },
  };
}
