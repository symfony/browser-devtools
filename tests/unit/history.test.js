import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { beforeEach, describe, mock, test } from 'node:test';
import { IDBCursor, IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createHistory } from '../../src/background/history.js';
import {
  MAX_ENTRY_BYTES,
  MAX_HISTORY_AGE_MS,
  MAX_HISTORY_BYTES,
  MAX_HISTORY_ENTRIES,
  MAX_ORIGIN_ENTRIES,
  MAX_ORIGIN_HISTORY_BYTES,
} from '../../src/shared/limits.js';
import { profileId } from '../../src/shared/profile-id.js';

const ORIGIN = 'http://app.test';
// Entries are dated from now: older ones expire.
const NOW = Date.now();
const entry = (token, startedAt, fields = {}) => ({
  token,
  origin: ORIGIN,
  link: null,
  url: `${ORIGIN}/${token}`,
  method: 'GET',
  status: 200,
  type: 'main_frame',
  tabId: 1,
  startedAt: NOW + startedAt,
  headersMs: 10,
  source: 'observed',
  toolbarHtml: null,
  summary: null,
  ...fields,
});
const bytesOf = (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
let history;

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  history = createHistory();
});

describe('history', () => {
  test('lists newest first, filtered by origin and bounded by the limit', async () => {
    await history.upsert(entry('aa0001', 1));
    await history.upsert(entry('aa0002', 3, { origin: 'http://other.test' }));
    await history.upsert(entry('aa0003', 2));
    assert.deepEqual(
      (await history.list()).map((e) => e.token),
      ['aa0002', 'aa0003', 'aa0001'],
    );
    assert.deepEqual(
      (await history.list({ origin: ORIGIN })).map((e) => e.token),
      ['aa0003', 'aa0001'],
    );
    assert.deepEqual(
      (await history.list({ limit: 1 })).map((e) => e.token),
      ['aa0002'],
    );
  });

  test("reads only the entries a list asks for: the site's, or those since a time", async () => {
    for (let i = 0; i < 20; i += 1) {
      await history.upsert(entry(`bb${String(i).padStart(4, '0')}`, 100 + i, { origin: 'http://other.test' }));
    }
    await history.upsert(entry('aa0001', 1));
    await history.upsert(entry('aa0002', 200, { tabId: 3 }));
    const steps = mock.method(IDBCursor.prototype, 'continue');
    assert.deepEqual(
      (await history.list({ origin: ORIGIN })).map((e) => e.token),
      ['aa0002', 'aa0001'],
    );
    assert.equal(steps.mock.callCount(), 0);
    assert.deepEqual(
      (await history.list({ tabId: 3, since: NOW + 150 })).map((e) => e.token),
      ['aa0002'],
    );
    assert.ok(steps.mock.callCount() <= 11, `${steps.mock.callCount()} entries read`);
    steps.mock.restore();
  });

  test('reads the stored sizes once, not on every write', async () => {
    const reads = mock.method(IDBObjectStore.prototype, 'getAll');
    for (let i = 1; i <= 5; i += 1) {
      await history.upsert(entry(`aa000${i}`, i));
    }
    await history.patch('aa0001', { panels: [] }, ORIGIN);
    await history.clear(ORIGIN);
    await history.upsert(entry('aa0009', 9));
    assert.equal(reads.mock.callCount(), 1);
    reads.mock.restore();
  });

  test('reads the stored sizes again after a cancelled write', async () => {
    for (let i = 0; i < MAX_ORIGIN_ENTRIES; i += 1) {
      await history.upsert(entry(`cc${String(i).padStart(4, '0')}`, i));
    }
    // Cancelled once the write and its retention ran, before the commit.
    const controller = new AbortController();
    const originalPut = IDBObjectStore.prototype.put;
    const write = mock.method(IDBObjectStore.prototype, 'put', function (...args) {
      if (this.name === 'profile-sizes') {
        queueMicrotask(() => controller.abort());
      }
      return originalPut.apply(this, args);
    });
    assert.equal(await history.upsert(entry('dd0001', 10_000), { signal: controller.signal }), null);
    write.mock.restore();
    await history.upsert(entry('dd0002', 10_001));
    const tokens = (await history.list({ origin: ORIGIN })).map((e) => e.token);
    assert.equal(tokens.length, MAX_ORIGIN_ENTRIES);
    assert.equal(tokens[0], 'dd0002');
    assert.equal(tokens.includes('cc0000'), false);
  });

  // A request that throws aborts its transaction with an AbortError, as a
  // cancellation does: only a cancelled write is not an error.
  test('reports a write that fails, rather than taking it for a cancellation', async () => {
    const originalPut = IDBObjectStore.prototype.put;
    const write = mock.method(IDBObjectStore.prototype, 'put', function (...args) {
      if (this.name === 'profiles') {
        throw new DOMException('Not cloneable', 'DataCloneError');
      }
      return originalPut.apply(this, args);
    });
    try {
      await assert.rejects(history.upsert(entry('ee0001', 1)));
    } finally {
      write.mock.restore();
    }
  });

  // The browser can close the connection, when its data is cleared: the next
  // write opens another one rather than failing until the worker restarts.
  test('opens the database again once the browser closed it', async () => {
    await history.upsert(entry('ee0002', 1));
    const originalTransaction = IDBDatabase.prototype.transaction;
    let closed = true;
    const transaction = mock.method(IDBDatabase.prototype, 'transaction', function (...args) {
      if (closed) {
        closed = false;
        throw new DOMException('The database connection is closing.', 'InvalidStateError');
      }
      return originalTransaction.apply(this, args);
    });
    try {
      assert.equal((await history.upsert(entry('ee0003', 2)))?.token, 'ee0003');
    } finally {
      transaction.mock.restore();
    }
  });

  test('bounds the list of one tab after filtering, so other tabs cannot push it out', async () => {
    await history.upsert(entry('aa0001', 1, { tabId: 2 }));
    await history.upsert(entry('aa0002', 2));
    await history.upsert(entry('aa0003', 3));
    assert.deepEqual(
      (await history.list({ origin: ORIGIN, tabId: 2, limit: 1 })).map((e) => e.token),
      ['aa0001'],
    );
  });

  test('keeps tokens from different origins separate', async () => {
    await history.upsert(entry('aa0001', 1));
    await history.upsert(entry('aa0001', 2, { origin: 'http://other.test', status: 500 }));
    assert.equal((await history.list()).length, 2);
    assert.equal((await history.get('aa0001', ORIGIN)).status, 200);
    assert.equal((await history.get('aa0001', 'http://other.test')).status, 500);
    assert.equal(await history.get('aa0001'), null);
  });

  test('keeps only the newest entries beyond the global cap', async () => {
    for (let i = 0; i < MAX_HISTORY_ENTRIES + 3; i += 1) {
      await history.upsert(entry(`t${String(i).padStart(5, '0')}`, i, { origin: `http://app${i % 3}.test` }));
    }
    const all = await history.list();
    assert.equal(all.length, MAX_HISTORY_ENTRIES);
    assert.equal(all.at(-1).token, 't00003');
  });

  test('bounds one origin and publishes its evictions after commit', async () => {
    const removed = [];
    history.subscribeRemovals((event) => removed.push(...event.ids));
    for (let i = 0; i < MAX_ORIGIN_ENTRIES + 3; i += 1) {
      await history.upsert(entry(`t${String(i).padStart(5, '0')}`, i));
    }
    assert.equal((await history.list()).length, MAX_ORIGIN_ENTRIES);
    assert.deepEqual(
      removed,
      ['t00000', 't00001', 't00002'].map((token) => profileId(ORIGIN, token)),
    );
  });

  test('keeps parallel patches without losing fields', async () => {
    await history.upsert(entry('aa0001', 1));
    await Promise.all([
      history.patch('aa0001', { summary: { route: 'home' } }, ORIGIN),
      history.patch('aa0001', { panels: [{ name: 'time' }] }, ORIGIN),
    ]);
    const stored = await history.get('aa0001', ORIGIN);
    assert.deepEqual(stored.summary, { route: 'home' });
    assert.deepEqual(stored.panels, [{ name: 'time' }]);
  });

  test('does not resurrect an entry when clear overlaps a patch', async () => {
    await history.upsert(entry('aa0001', 1));
    await Promise.all([history.patch('aa0001', { summary: { route: 'home' } }, ORIGIN), history.clear(ORIGIN)]);
    assert.deepEqual(await history.list(), []);
    assert.equal(await history.patch('aa0001', { summary: {} }, ORIGIN), null);
  });

  test('rejects collection work started before a clear without affecting other origins', async () => {
    const generation = history.generation(ORIGIN);
    const otherOrigin = 'http://other.test';
    const otherGeneration = history.generation(otherOrigin);
    const clearing = history.clear(ORIGIN);
    assert.notEqual(history.generation(ORIGIN), generation);
    await clearing;
    assert.equal(await history.upsert(entry('aa0001', 1), { generation }), null);
    assert.notEqual(
      await history.upsert(entry('aa0001', 1, { origin: otherOrigin }), { generation: otherGeneration }),
      null,
    );
    await history.clear();
    assert.equal(
      await history.upsert(entry('aa0002', 2, { origin: otherOrigin }), { generation: otherGeneration }),
      null,
    );
  });

  test('rejects aborted collection writes', async () => {
    const controller = new AbortController();
    controller.abort();
    assert.equal(await history.upsert(entry('aa0001', 1), { signal: controller.signal }), null);
    assert.deepEqual(await history.list(), []);
    await history.upsert(entry('aa0001', 1));
    assert.equal(
      await history.patch('aa0001', { summary: { route: 'home' } }, ORIGIN, { signal: controller.signal }),
      null,
    );
    assert.equal((await history.get('aa0001', ORIGIN)).summary, null);
  });

  test('rolls back collection writes cancelled before transaction commit', async () => {
    await history.upsert(entry('aa0001', 1));
    const controller = new AbortController();
    const originalPut = IDBObjectStore.prototype.put;
    const read = mock.method(IDBObjectStore.prototype, 'put', function (...args) {
      const request = originalPut.apply(this, args);
      if (this.name === 'profile-sizes') {
        queueMicrotask(() => controller.abort());
      }
      return request;
    });
    try {
      assert.equal(
        await history.patch('aa0001', { summary: { route: 'home' } }, ORIGIN, { signal: controller.signal }),
        null,
      );
      assert.equal((await history.get('aa0001', ORIGIN)).summary, null);
    } finally {
      read.mock.restore();
    }
  });

  test('bounds individual entries before storing or notifying', async () => {
    const seen = [];
    history.subscribe((next) => seen.push(next));
    assert.equal(await history.upsert(entry('aa0001', 1, { toolbarHtml: 'a'.repeat(MAX_ENTRY_BYTES) })), null);
    assert.deepEqual(await history.list(), []);
    assert.deepEqual(seen, []);
    await history.upsert(entry('aa0001', 1));
    assert.equal(await history.patch('aa0001', { toolbarHtml: 'a'.repeat(MAX_ENTRY_BYTES) }, ORIGIN), null);
    assert.equal((await history.get('aa0001', ORIGIN)).toolbarHtml, null);
  });

  test('bounds per-origin and global UTF-8 payload bytes', async () => {
    const toolbarHtml = 'a'.repeat(1024 * 1024);
    for (let i = 0; i < 10; i += 1) {
      await history.upsert(entry(`t${String(i).padStart(5, '0')}`, i, { toolbarHtml }));
    }
    let all = await history.list();
    assert.ok(all.reduce((sum, item) => sum + bytesOf(item), 0) <= MAX_ORIGIN_HISTORY_BYTES);
    assert.ok(all.length < 10);
    for (let i = 10; i < 50; i += 1) {
      await history.upsert(
        entry(`t${String(i).padStart(5, '0')}`, i, { toolbarHtml, origin: `http://app${i % 10}.test` }),
      );
    }
    all = await history.list();
    assert.ok(all.reduce((sum, item) => sum + bytesOf(item), 0) <= MAX_HISTORY_BYTES);
    assert.ok(all.length < 40);
  });

  test('drops the raw toolbar fragment once a summary exists', async () => {
    await history.upsert(entry('aa0001', 1));
    const fetched = await history.patch('aa0001', { toolbarHtml: '<div>toolbar</div>' }, ORIGIN);
    assert.equal(fetched.toolbarHtml, '<div>toolbar</div>');
    const parsed = await history.patch('aa0001', { summary: { route: 'home' } }, ORIGIN);
    assert.equal(parsed.toolbarHtml, null);
    assert.deepEqual((await history.get('aa0001', ORIGIN)).summary, { route: 'home' });
  });

  test('observed data wins without discarding enrichment', async () => {
    await history.upsert(
      entry('aa0001', 1, { source: 'polled', headersMs: null, tabId: -1, summary: { route: 'home' } }),
    );
    await history.upsert(entry('aa0001', 2));
    await history.upsert(entry('aa0001', 3, { source: 'polled', status: null, headersMs: null }));
    assert.partialDeepStrictEqual(await history.get('aa0001', ORIGIN), {
      source: 'observed',
      headersMs: 10,
      startedAt: NOW + 2,
      summary: { route: 'home' },
    });
  });

  test('drops entries older than the history keeps', async () => {
    await history.upsert(entry('aa0001', -MAX_HISTORY_AGE_MS - 1));
    await history.upsert(entry('aa0002', 0));
    assert.deepEqual(
      (await history.list()).map((stored) => stored.token),
      ['aa0002'],
    );
  });

  test('tells listeners which entry was replaced', async () => {
    const seen = [];
    history.subscribe((next, previous) => seen.push([next.token, previous?.status ?? null]));
    await history.upsert(entry('aa0001', 1, { status: 500 }));
    await history.patch('aa0001', { summary: { route: 'home' } }, ORIGIN);
    assert.deepEqual(seen, [
      ['aa0001', null],
      ['aa0001', 500],
    ]);
  });

  test('clears one origin or everything and publishes all removed identities', async () => {
    const changes = [];
    history.subscribeRemovals((event) => changes.push(event));
    await history.upsert(entry('aa0001', 1));
    await history.upsert(entry('aa0002', 2, { origin: 'http://other.test' }));
    await history.clear(ORIGIN);
    assert.deepEqual(
      (await history.list()).map((e) => e.token),
      ['aa0002'],
    );
    assert.deepEqual(changes[0], { type: 'removed', ids: [profileId(ORIGIN, 'aa0001')], origin: ORIGIN });
    await history.clear();
    assert.deepEqual(await history.list(), []);
    assert.deepEqual(changes[1].ids, [profileId('http://other.test', 'aa0002')]);
  });
});
