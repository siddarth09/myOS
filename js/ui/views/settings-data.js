/** Export, import and reset of the data on this device. */
import { h } from '../dom.js';
import { button, confirmDialog, openModal, panel, submitForm, toast } from '../components/index.js';
import { changes, unsent } from './settings-sync.js';

const words = (table) => { const text = table.replaceAll('_', ' '); return text[0].toUpperCase() + text.slice(1); };

export function dataPanel(repo) {
  const input = h('input', {
    type: 'file', accept: '.json,application/json', class: 'sr-only', tabindex: '-1', 'aria-label': 'Athlete OS export file',
    on: { change: async () => { const [file] = input.files; input.value = ''; if (file) await preview(repo, file); } },
  });
  const line = (title, text, control) => h('div', { class: 'row' }, h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, title), h('div', { class: 'row-meta' }, text)), control);
  return {
    el: panel({ title: 'Data' }, h('div', { class: 'rows' },
      line('Export', 'Everything you logged, in one JSON file. The offer letter itself is not in it.', button({ label: 'Export JSON', small: true, icon: 'download', busyLabel: 'Exporting…', onClick: () => download(repo) })),
      line('Import', 'Adds entries from an export file. You see what is in it first.', button({ label: 'Import JSON', small: true, icon: 'upload', onClick: () => { input.click(); } })),
      line('Reset this device', 'Clears the downloaded copy and fetches it again. Your account is not touched.', button({ label: 'Reset', kind: 'danger', small: true, busyLabel: 'Resetting…', onClick: () => reset(repo) }))), input),
  };
}

async function download(repo) {
  try {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await repo.exportJson(), null, 2)], { type: 'application/json' }));
    const link = h('a', { href: url, download: `athlete-os-${repo.today()}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('Export saved to your downloads.', { kind: 'ok' });
  } catch (err) {
    toast(err.message || 'The export did not finish. Try again.', { kind: 'error' });
  }
}

async function preview(repo, file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    toast('That file is not valid JSON. Choose a file exported from Athlete OS.', { kind: 'error' });
    return;
  }
  const { ok, error, counts } = await repo.previewImport(data);
  if (!ok) { toast(error, { kind: 'error' }); return; }
  const filled = Object.entries(counts).filter(([, n]) => n > 0);
  const total = filled.reduce((sum, [, n]) => sum + n, 0);
  if (!total) { toast('That export has no entries in it.', { kind: 'warn' }); return; }
  const when = new Date(data.exported_at);
  const exported = Number.isNaN(when.getTime()) ? '' : ` Exported ${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(when)}.`;
  const form = h('form', { class: 'stack' },
    h('p', null, `${file.name} has ${total} ${total === 1 ? 'entry' : 'entries'}.${exported}`),
    h('div', { class: 'table-wrap import-counts', tabindex: '0', role: 'region', 'aria-label': 'Entries in the file' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Kind'), h('th', { scope: 'col', class: 'num' }, 'Entries'))),
      h('tbody', null, filled.map(([table, n]) => h('tr', null, h('td', null, words(table)), h('td', { class: 'num' }, n)))))),
    h('p', { class: 'muted small' }, 'Entries that are also on this device are replaced by the ones in the file. Everything else stays.'));
  const submit = button({ label: `Import ${total} ${total === 1 ? 'entry' : 'entries'}`, kind: 'primary', onClick: async () => {
    const done = await submitForm(form, submit, () => repo.importJson(data));
    if (!done) return;
    modal.close();
    toast(`${total} ${total === 1 ? 'entry' : 'entries'} imported.`, { kind: 'ok' });
  } });
  const modal = openModal({ title: 'Import this file?', body: form, actions: [button({ label: 'Cancel', onClick: () => { modal.close(); } }), submit] });
}

async function reset(repo) {
  if (!navigator.onLine) { toast('Connect to the internet first. A reset has to fetch your data again.', { kind: 'warn' }); return; }
  const waiting = unsent();
  const sure = await confirmDialog({
    title: waiting ? `${changes(waiting)} not sent yet` : 'Reset this device?',
    message: waiting ? 'They are kept and sent after the reset. Everything else on this device is cleared and fetched again.' : 'The copy on this device is cleared and fetched again from your account.',
    confirmLabel: 'Reset device', danger: true,
  });
  if (!sure) return;
  try {
    await repo.resetLocal();
    if (await repo.settings()) toast('This device has a fresh copy of your data.', { kind: 'ok' });
    else toast('The device is cleared, but your data has not arrived yet. Check your connection and use Sync now.', { kind: 'warn' });
  } catch (err) {
    toast(err.message || 'The reset did not finish. Try again.', { kind: 'error' });
  }
}
