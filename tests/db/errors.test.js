import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyError, readableError, storageError } from '../../js/db/errors.js';

test('a database without the current migrations stops the sync instead of refusing each change', () => {
  for (const code of ['PGRST202', 'PGRST204', 'PGRST205', '42P01']) {
    assert.equal(classifyError({ code, message: 'x' }, 404), 'transient', code);
    assert.match(readableError({ code, message: 'x' }), /supabase db push/, code);
  }
  assert.equal(classifyError({ code: '23514' }, 400), 'permanent');
});

test('a full disk is recognised however Dexie wraps it', () => {
  const quota = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  assert.match(storageError(quota).message, /out of storage/);
  assert.match(storageError(Object.assign(new Error('aborted'), { name: 'AbortError', inner: quota })).message, /out of storage/);
  const other = new Error('something else');
  assert.equal(storageError(other), other);
});
