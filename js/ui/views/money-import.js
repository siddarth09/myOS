/** Import a bank CSV: choose a file, check what was understood, then save (CLAUDE.md §7.8). */
import { h, mount } from '../dom.js';
import { badge, button, icon, openModal, segmented, toast } from '../components/index.js';
import { parseCsv } from '../../core/money.js';
import { formatDay } from '../../util/dates.js';
import { formatMoney } from '../../util/format.js';
import { attempt, plural } from './habits-kit.js';
import { categoryNames, flipKinds, mapKey, markDuplicates } from './money-match.js';

const MAX_BYTES = 5 * 1024 * 1024;
const PREVIEW_ROWS = 200;
const CREATE = '__create';

/**
 * @param {object} repo
 * @param {(date: string) => void} onImported gets the newest imported day, so Money can show its month
 */
export function openImport(repo, onImported) {
  const body = h('div', { class: 'stack' });
  const modal = openModal({ title: 'Import transactions', body, wide: true });
  chooseFile();

  function chooseFile(message) {
    const input = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', class: 'sr-only', on: { change: () => read(input.files[0]) } });
    const drop = h('label', { class: 'csv-drop' }, input, icon('upload', 28), h('span', { class: 'row-title' }, 'Choose a CSV file'), h('span', { class: 'muted small' }, 'or drop it here'));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); read(e.dataTransfer.files[0]); });
    mount(body, message && h('p', { class: 'form-error', role: 'alert' }, message), drop,
      h('p', { class: 'muted small' }, 'It needs a date and an amount column. Category and note are used when present. Dates can be 12/24/2026 or 2026-12-24. Nothing is saved until you confirm.'));
  }

  async function read(file) {
    if (!file) return;
    if (file.size > MAX_BYTES) { chooseFile(`${file.name} is larger than 5 MB. Export a shorter period.`); return; }
    const text = await file.text().catch(() => null);
    if (text === null) { chooseFile(`${file.name} could not be read. Try exporting it again.`); return; }
    const { rows, errors } = parseCsv(text);
    if (!rows.length) {
      chooseFile(errors.length ? `Nothing to import. Line ${errors[0].line}: ${errors[0].message}.` : `${file.name} has no rows.`);
      return;
    }
    const dates = rows.map((r) => r.date).sort();
    const [existing, categories] = await Promise.all([
      repo.list('transactions', { from: dates[0], to: dates.at(-1) }), repo.list('categories', { orderBy: 'sort' })]);
    // A file with no negative amount at all most likely writes spending as positive.
    review({ file, parsed: rows, errors, existing, categories, flipped: rows.every((r) => r.kind === 'income') });
  }

  function review({ file, parsed, errors, existing, categories, flipped }) {
    const rows = markDuplicates(flipped ? flipKinds(parsed) : parsed, existing);
    const picked = new Set(rows.map((r, i) => (r.match === 'duplicate' ? -1 : i)).filter((i) => i >= 0));
    const names = categoryNames(rows, categories);
    const mapping = new Map(names.map((n) => [n.key, n.categoryId ?? '']));
    const count = (match) => rows.filter((r) => r.match === match).length;
    const submit = button({ label: '', kind: 'primary', busyLabel: 'Importing…', onClick: () => save() });
    const refresh = () => {
      submit.querySelector('span').textContent = picked.size ? `Import ${plural(picked.size, 'transaction')}` : 'Nothing selected';
      submit.disabled = picked.size === 0;
    };

    async function save() {
      const created = new Map();
      const done = await attempt(async () => {
        const chosen = [...picked].sort((a, b) => a - b).map((i) => rows[i]);
        const wanted = names.filter((n) => mapping.get(n.key) === CREATE && chosen.some((r) => mapKey(r) === n.key));
        const sort = Math.max(0, ...categories.map((c) => c.sort ?? 0));
        const fresh = await repo.saveMany('categories', wanted.map((n, i) => ({ name: n.name, kind: n.kind, sort: sort + i + 1 })));
        wanted.forEach((n, i) => created.set(n.key, fresh[i].id));
        const saved = await repo.saveMany('transactions', chosen.map((r) => ({
          date: r.date, amount: r.amount, kind: r.kind, note: r.note || null, category_id: created.get(mapKey(r)) ?? (mapping.get(mapKey(r)) || null),
        })));
        modal.close();
        onImported?.(saved.map((s) => s.date).sort().at(-1));
        toast(`Imported ${plural(saved.length, 'transaction')}.`, {
          kind: 'ok', actionLabel: 'Undo',
          onAction: () => attempt(async () => {
            await repo.removeMany('transactions', saved.map((s) => s.id));
            await repo.removeMany('categories', [...created.values()]);
            toast('Import undone.');
          }),
        });
      });
      if (!done) refresh();
    }

    const facts = [
      h('li', null, h('strong', null, String(rows.length)), ` ${rows.length === 1 ? 'row' : 'rows'} read`),
      count('duplicate') > 0 && h('li', null, h('strong', null, String(count('duplicate'))), ' already logged, left out'),
      count('possible') > 0 && h('li', { class: 'text-due' }, h('strong', null, String(count('possible'))), ' may be logged already, check them'),
      errors.length > 0 && h('li', { class: 'text-error' }, h('strong', null, String(errors.length)), ` ${errors.length === 1 ? 'line' : 'lines'} skipped`),
    ];
    mount(body,
      h('div', { class: 'split' }, h('p', { class: 'row-title csv-name' }, file.name), button({ label: 'Choose another file', small: true, onClick: () => { chooseFile(); } })),
      h('ul', { class: 'csv-facts' }, facts),
      h('div', { class: 'stack stack--sm' }, h('p', { class: 'field-label' }, 'In this file, spending is written as'),
        segmented({ label: 'How spending is written', value: flipped ? 'plus' : 'minus', options: [{ value: 'minus', label: 'Negative, −12.50' }, { value: 'plus', label: 'Positive, 12.50' }],
          onChange: (v) => review({ file, parsed, errors, existing, categories, flipped: v === 'plus' }) })),
      errors.length > 0 && h('details', { class: 'chart-table' }, h('summary', null, `See the skipped ${errors.length === 1 ? 'line' : 'lines'}`),
        h('ul', { class: 'csv-errors' }, errors.slice(0, 50).map((e) => h('li', null, h('span', { class: 'num' }, `Line ${e.line}`), h('span', null, `${e.message}.`))), errors.length > 50 && h('li', null, `and ${errors.length - 50} more`))),
      h('section', { class: 'stack stack--sm' }, h('h3', null, 'Categories'), h('div', { class: 'csv-map' }, names.map((n) => mapRow(n, categories, mapping)))),
      h('section', { class: 'stack stack--sm' }, h('h3', null, 'Transactions'), table(rows, picked, refresh)),
      h('div', { class: 'csv-submit' }, submit));
    refresh();
  }

  function mapRow(n, categories, mapping) {
    const label = n.name || 'No category in the file';
    const select = h('select', { class: 'input', 'aria-label': `Category for ${label}, ${n.kind}`, on: { change: () => mapping.set(n.key, select.value) } },
      h('option', { value: '' }, 'Uncategorized'), n.name && !n.categoryId && h('option', { value: CREATE }, `Create "${n.name}"`),
      categories.filter((c) => c.kind === n.kind).map((c) => h('option', { value: c.id }, c.name)));
    select.value = mapping.get(n.key) ?? '';
    return h('div', { class: 'csv-map-row' }, h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, label), h('div', { class: 'row-meta' }, `${n.count} ${n.kind === 'income' ? 'income' : n.count === 1 ? 'expense' : 'expenses'}`)), select);
  }

  function table(rows, picked, refresh) {
    // Rows that need a decision come first.
    const order = { possible: 0, duplicate: 1, new: 2 };
    const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => order[a.r.match] - order[b.r.match] || (a.r.date < b.r.date ? 1 : -1));
    return h('div', null, h('ul', { class: 'csv-rows' }, sorted.slice(0, PREVIEW_ROWS).map(({ r, i }) => {
      const box = h('input', { type: 'checkbox', checked: picked.has(i), on: { change: () => { if (box.checked) picked.add(i); else picked.delete(i); refresh(); } } });
      return h('li', null, h('label', { class: 'check-row' }, box,
        h('span', { class: 'check-row-text' }, h('span', { class: 'csv-note' }, r.note || r.category || 'No note'),
          h('span', { class: 'row-meta' }, formatDay(r.date, { month: 'short', day: 'numeric', year: 'numeric' }), ' ', r.match === 'duplicate' ? badge('Already logged') : r.match === 'possible' && badge('Possible duplicate', 'warn'))),
        h('span', { class: 'row-value' }, `${r.kind === 'income' ? '+' : ''}${formatMoney(r.amount)}`)));
    })), rows.length > PREVIEW_ROWS && h('p', { class: 'muted small' }, `Showing ${PREVIEW_ROWS} of ${rows.length}. The rest are handled the same way.`));
  }
}
