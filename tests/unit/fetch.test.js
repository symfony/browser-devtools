import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { fetchText } from '../../src/profiler/client.js';
import { MAX_CONCURRENT_FETCHES, MAX_QUEUED_FETCHES, MAX_RESPONSE_BYTES } from '../../src/shared/limits.js';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const response = (body, extra = {}) =>
  new Response(body, { headers: { 'content-type': 'text/html; charset=UTF-8', ...extra } });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('bounded profiler downloads', () => {
  test('reads split UTF-8 chunks and uses credentialed requests without redirects', async () => {
    let options;
    const encoded = new TextEncoder().encode('<p>é</p>');
    globalThis.fetch = async (_, init) => {
      options = init;
      return response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoded.slice(0, 4));
            controller.enqueue(encoded.slice(4));
            controller.close();
          },
        }),
      );
    };
    assert.equal(await fetchText('http://app.test/_wdt/aa0001'), '<p>é</p>');
    assert.partialDeepStrictEqual(options, { credentials: 'include', cache: 'no-store', redirect: 'error' });
  });

  test('rejects oversized streams even when Content-Length claims a small body', async () => {
    let canceled = false;
    globalThis.fetch = async () =>
      response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(MAX_RESPONSE_BYTES));
            controller.enqueue(new Uint8Array(1));
          },
          cancel() {
            canceled = true;
          },
        }),
        { 'content-length': '1' },
      );
    await assert.rejects(fetchText('http://app.test/_wdt/aa0001'), /byte budget/);
    assert.equal(canceled, true);
  });

  test('rejects non-HTML and a declared oversized body before reading', async () => {
    globalThis.fetch = async () => new Response('not HTML', { headers: { 'content-type': 'application/json' } });
    await assert.rejects(fetchText('http://app.test/_wdt/aa0001'), /not HTML/);
    globalThis.fetch = async () => response('', { 'content-length': String(MAX_RESPONSE_BYTES + 1) });
    await assert.rejects(fetchText('http://app.test/_wdt/aa0001'), /byte budget/);
  });

  test('cancels a stalled body when its timeout expires', async () => {
    let canceled = false;
    globalThis.fetch = async () =>
      response(
        new ReadableStream({
          cancel() {
            canceled = true;
          },
        }),
      );
    await assert.rejects(fetchText('http://app.test/_wdt/aa0001', { timeoutMs: 10 }));
    assert.equal(canceled, true);
  });

  test('limits concurrent transfers and removes canceled or expired queued work', async () => {
    const controllers = Array.from({ length: MAX_CONCURRENT_FETCHES }, () => new AbortController());
    let started = 0;
    globalThis.fetch = async () => {
      started += 1;
      return response(new ReadableStream());
    };
    const first = controllers.map((controller) =>
      fetchText('http://app.test/_wdt/aa0001', { signal: controller.signal }).catch(() => null),
    );
    await tick();
    assert.equal(started, MAX_CONCURRENT_FETCHES);
    const controller = new AbortController();
    const canceled = fetchText('http://app.test/_wdt/aa0002', { signal: controller.signal }).catch(
      (error) => error.name,
    );
    controller.abort();
    assert.equal(await canceled, 'AbortError');
    await assert.rejects(fetchText('http://app.test/_wdt/aa0003', { timeoutMs: 10 }));
    assert.equal(started, MAX_CONCURRENT_FETCHES);
    controllers.forEach((item) => {
      item.abort();
    });
    await Promise.all(first);
    globalThis.fetch = async () => response('<p>slot released</p>');
    assert.equal(await fetchText('http://app.test/_wdt/aa0004'), '<p>slot released</p>');
  });
});

test('refuses excess queued work before starting its network request', async () => {
  const controllers = Array.from({ length: MAX_CONCURRENT_FETCHES + MAX_QUEUED_FETCHES }, () => new AbortController());
  let started = 0;
  globalThis.fetch = async () => {
    started += 1;
    return response(new ReadableStream());
  };
  const pending = controllers.map((controller) =>
    fetchText('http://app.test/_wdt/aa0001', { signal: controller.signal }).catch(() => null),
  );
  try {
    await tick();
    assert.equal(started, MAX_CONCURRENT_FETCHES);
    await assert.rejects(fetchText('http://app.test/_wdt/aa0002'), /queue is full/);
    assert.equal(started, MAX_CONCURRENT_FETCHES);
  } finally {
    // Cancel queued work first so releasing active transfers cannot launch it.
    for (const controller of controllers.toReversed()) {
      controller.abort();
    }
    await Promise.all(pending);
  }
  globalThis.fetch = async () => response('<p>queue released</p>');
  assert.equal(await fetchText('http://app.test/_wdt/aa0003'), '<p>queue released</p>');
});
