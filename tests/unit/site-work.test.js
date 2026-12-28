import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSiteWork } from '../../src/background/site-work.js';

const site = { origin: 'http://app.localhost', enabled: true };

test('runs one task per key and stops it when the site settings change', async () => {
  let settings = site;
  const work = createSiteWork({ get: () => settings });
  let runs = 0;
  const task = ({ signal }) => {
    runs += 1;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  };
  const first = work.run('key', site, { label: 'Test', fallback: 0 }, task);
  const second = work.run('key', site, { label: 'Test', fallback: 0 }, task);
  assert.equal(first, second);
  assert.equal(runs, 1);

  settings = { ...site, enabled: false };
  work.abortStale();
  assert.equal(await first, 0);
});

test('reports failures and answers with the fallback', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const work = createSiteWork({ get: () => site });
  const result = await work.run('key', site, { label: 'Reading', fallback: null }, async () => {
    throw new Error('offline');
  });
  assert.equal(result, null);
  assert.equal(warn.mock.calls[0].arguments[0], 'Reading failed');
});

test('cancels the tasks of one site', async () => {
  const work = createSiteWork({ get: () => site });
  const seen = [];
  const task = ({ signal, current }) =>
    new Promise((resolve) => {
      signal.addEventListener('abort', () => {
        seen.push(current());
        resolve('stopped');
      });
    });
  const pending = work.run('a', site, { label: 'Test', fallback: null }, task);
  work.cancel('http://other.localhost');
  work.cancel(site.origin);
  assert.equal(await pending, 'stopped');
  assert.deepEqual(seen, [false]);
});

test('starts again a task asked for right after it was cancelled', async () => {
  const work = createSiteWork({ get: () => site });
  // Still settling when the next request comes in.
  const cancelled = work.run('key', site, { label: 'Test', fallback: null }, () => new Promise(() => {}));
  work.cancel(site.origin);
  const next = work.run('key', site, { label: 'Test', fallback: null }, async () => 'fresh');
  assert.notEqual(next, cancelled);
  assert.equal(await next, 'fresh');
});
