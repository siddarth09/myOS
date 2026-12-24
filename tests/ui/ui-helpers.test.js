import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeUrl } from '../../js/ui/dom.js';
import { niceTicks } from '../../js/ui/components/chart-parts.js';

test('links a user pastes can only be ordinary links', () => {
  const base = 'https://sid.github.io/athlete-os/';
  for (const url of ['https://x.com', 'http://x.com', '#career', 'assets/a.svg', 'blob:https://sid.github.io/1', 'mailto:a@b.c', 'data:image/png;base64,AA']) assert.equal(isSafeUrl(url, base), true, url);
  for (const url of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'java\tscript:alert(1)', '\u0001javascript:alert(1)', 'vbscript:x', 'data:text/html,<script>', 'data:image/svg+xml,<svg>', 'file:///etc/passwd', 'https://']) assert.equal(isSafeUrl(url, base), false, JSON.stringify(url));
});

test('counts get whole-number ticks', () => {
  assert.deepEqual(niceTicks(0, 1, 4, true), [0, 1]);
  assert.deepEqual(niceTicks(0, 2, 4, true), [0, 1, 2]);
  assert.ok(niceTicks(0, 10, 4, true).every(Number.isInteger));
  assert.deepEqual(niceTicks(0, 1), [0, 0.25, 0.5, 0.75, 1]);
});
