import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathOf, summaryLine } from '../../src/shared/format.js';

test('shows the path and query of a request URL', () => {
  assert.equal(pathOf('http://127.0.0.1:8000/api/items?page=2#top'), '/api/items?page=2');
  assert.equal(pathOf('not a url'), 'not a url');
  assert.equal(pathOf(null), '');
});

test('joins the figures a summary has', () => {
  assert.equal(
    summaryLine({ route: 'home', timeMs: 12, memoryMiB: 4, queryCount: 1, deprecations: 2 }),
    'home · 12ms · 4 MiB · 1 query · 2 deprecations',
  );
  assert.equal(
    summaryLine({ route: null, timeMs: null, memoryMiB: null, queryCount: 0, deprecations: 0 }),
    '0 queries',
  );
});
