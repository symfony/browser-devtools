import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesQuery } from '../../src/devtools/requests-filter.js';

const entry = (fields) => ({
  token: 'a1b2c3',
  url: 'http://app.test/form',
  method: 'POST',
  status: 303,
  type: 'main_frame',
  source: 'observed',
  summary: { route: 'form' },
  ...fields,
});

test('matches the start of the status while a number is typed', () => {
  for (const query of ['3', '30', '303']) {
    assert.equal(matchesQuery(entry(), query), true, query);
  }
  assert.equal(matchesQuery(entry(), '302'), false);
  assert.equal(matchesQuery(entry({ token: 'b3b3b3', status: 200 }), '3'), false);
  assert.equal(matchesQuery(entry({ status: null }), '3'), false);
});

test('matches status classes, methods, types and sources', () => {
  assert.equal(matchesQuery(entry(), '3xx'), true);
  assert.equal(matchesQuery(entry(), '2xx'), false);
  assert.equal(matchesQuery(entry(), 'post'), true);
  assert.equal(matchesQuery(entry(), 'get'), false);
  assert.equal(matchesQuery(entry(), 'page'), true);
  assert.equal(matchesQuery(entry(), 'xhr'), false);
  assert.equal(matchesQuery(entry({ source: 'polled' }), 'polled'), true);
});

test('treats errors as failed statuses or logged errors', () => {
  assert.equal(matchesQuery(entry({ status: 500 }), 'error'), true);
  assert.equal(matchesQuery(entry({ status: 200, summary: { logErrors: 2 } }), 'error'), true);
  assert.equal(matchesQuery(entry({ status: 200 }), 'error'), false);
});

test('matches free text in the path, route and token, every term required', () => {
  assert.equal(matchesQuery(entry(), 'form'), true);
  assert.equal(matchesQuery(entry(), 'a1b2'), true);
  assert.equal(matchesQuery(entry(), 'post form'), true);
  assert.equal(matchesQuery(entry(), 'post missing'), false);
  assert.equal(matchesQuery(entry(), '  '), true);
});
