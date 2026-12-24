/** Sign in with a password. An emailed link, or the code from the same email, is the fallback. */
import { h, field, formData, mount } from '../dom.js';
import { brandMark } from '../components/icon.js';
import { button, submitForm } from '../components/modal.js';
import { client, sendMagicLink, signInWithPassword } from '../../db/remote.js';
import { LOCAL_INBOX_URL, OWNER_EMAIL } from '../../config.js';

const EMAIL_KEY = 'athlete-os-email';

/** Success fires onAuthChange, and main.js takes over. */
async function verifyCode(email, code) {
  const token = code.replace(/\s/g, '');
  if (!/^\d{6,10}$/.test(token)) throw new Error('Enter the digits from the email, without letters.');
  const { error } = await client().auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code is wrong or has expired. Send a new email and try again.' : error.message);
}

export async function render(root, { params = {} } = {}) {
  const body = h('div', { class: 'stack' });
  root.append(h('div', { class: 'gatehouse-inner' }, h('span', { class: 'wordmark' }, brandMark(30), 'Athlete OS'), body));

  function askEmail(error) {
    const submit = button({ label: 'Sign in', kind: 'primary', type: 'submit', busyLabel: 'Signing in…' });
    const link = button({ label: 'Email me a sign-in link', onClick: () => emailLink() });
    const form = h('form', { class: 'stack' },
      field({ label: 'Email', name: 'email', type: 'email', required: true, autocomplete: 'email', inputmode: 'email', value: OWNER_EMAIL || (localStorage.getItem(EMAIL_KEY) ?? '') }),
      field({ label: 'Password', name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
      submit);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      // The raw value: formData trims, and a password may start or end with a space.
      const signedIn = await submitForm(form, submit, ({ email }) => signInWithPassword(email, form.elements.password.value));
      if (signedIn) localStorage.setItem(EMAIL_KEY, formData(form).email);
    });
    async function emailLink() {
      if (link.disabled || !form.elements.email.reportValidity()) return;
      const { email } = formData(form);
      if (await submitForm(form, link, () => sendMagicLink(email))) {
        localStorage.setItem(EMAIL_KEY, email);
        checkEmail(email);
      }
    }
    mount(body, h('h1', null, 'Sign in'),
      error && h('p', { class: 'form-error', role: 'alert' }, `${error.replace(/\.?$/, '.')} You can send a new link below.`),
      params.notice && !error && h('p', { class: 'banner banner--warn', role: 'status' }, params.notice),
      h('p', { class: 'muted' }, 'You stay signed in on this device.'), form,
      h('div', { class: 'stack stack--sm' }, h('p', { class: 'muted small' }, 'No password yet? Get a link by email, then set a password in Settings.'), link));
  }

  function checkEmail(email) {
    const submit = button({ label: 'Sign in with code', kind: 'primary', type: 'submit' });
    const form = h('form', { class: 'stack' },
      field({ label: 'Code from the email', name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 12 }), submit);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!submit.disabled) submitForm(form, submit, ({ code }) => verifyCode(email, code));
    });
    const heading = h('h1', { tabindex: '-1' }, 'Check your email');
    mount(body, heading,
      h('p', { class: 'muted' }, 'A sign-in link is on its way to ', h('strong', null, email), '. It works once and for one hour. Open it in this browser: another browser, or the one inside a mail app, cannot finish the sign-in.'),
      LOCAL_INBOX_URL && h('div', { class: 'banner banner--warn' },
        h('p', null, 'This is the local test setup, so nothing reaches your real inbox. Open the newest email in the test inbox and select its link. You do not need a code.'),
        h('a', { class: 'btn btn--primary', href: LOCAL_INBOX_URL, target: '_blank', rel: 'noopener' }, 'Open test inbox')),
      h('details', { class: 'login-code' }, h('summary', null, 'My email shows a code'), form),
      button({ label: 'Use another email or resend', onClick: () => { askEmail(); } }));
    heading.focus();
  }

  askEmail(params.error);
}
