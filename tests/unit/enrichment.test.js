import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createEnricher } from '../../src/background/enricher.js';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const sites = new Map();
  const listeners = [];
  const stored = new Map();
  for (const origin of ['http://one.test', 'http://two.test']) {
    sites.set(origin, { origin, enabled: true, profilerBase: origin, hideToolbar: false });
    stored.set(origin, { token: 'aa0001', origin, toolbarHtml: null, summary: null });
  }
  let generation = '0';
  const registry = {
    load: async () => {},
    get: (origin) => sites.get(origin),
    subscribe: (fn) => listeners.push(fn),
  };
  const history = {
    generation: () => generation,
    get: async (_, origin) => stored.get(origin) ?? null,
    patch: async (_, fields, origin, guard) => {
      if (guard.generation !== generation || guard.signal.aborted) {
        return null;
      }
      const next = { ...stored.get(origin), ...fields };
      stored.set(origin, next);
      return next;
    },
    subscribe: () => {},
  };
  const enricher = createEnricher({ sites: registry, history });
  enricher.install();
  return {
    enricher,
    stored,
    sites,
    disable(origin) {
      sites.set(origin, { ...sites.get(origin), enabled: false });
      listeners.forEach((fn) => {
        fn();
      });
    },
    clear() {
      generation = '1';
    },
  };
}

test('deduplicates one profile while keeping identical tokens on different origins separate', async () => {
  const { enricher } = setup();
  const requests = [];
  const responses = [];
  globalThis.fetch = (url) => {
    requests.push(url);
    return new Promise((resolve) => {
      responses.push(resolve);
    });
  };
  const first = enricher.enrich('aa0001', 'http://one.test');
  const duplicate = enricher.enrich('aa0001', 'http://one.test');
  const second = enricher.enrich('aa0001', 'http://two.test');
  await tick();
  assert.deepEqual(requests, ['http://one.test/_wdt/aa0001', 'http://two.test/_wdt/aa0001']);
  responses.forEach((resolve) => {
    resolve(new Response('<div>toolbar</div>', { headers: { 'content-type': 'text/html' } }));
  });
  const results = await Promise.all([first, duplicate, second]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[2].origin, 'http://two.test');
});

for (const action of ['disable', 'clear']) {
  test(`does not save enrichment after ${action}`, async () => {
    const setupResult = setup();
    let respond;
    globalThis.fetch = () =>
      new Promise((resolve) => {
        respond = resolve;
      });
    const pending = setupResult.enricher.enrich('aa0001', 'http://one.test');
    await tick();
    if (action === 'disable') {
      setupResult.disable('http://one.test');
    } else {
      setupResult.clear();
    }
    respond(new Response('<div>toolbar</div>', { headers: { 'content-type': 'text/html' } }));
    assert.equal(await pending, null);
    assert.equal(setupResult.stored.get('http://one.test').toolbarHtml, null);
  });
}

test('fetches only the known profile exception on its exact origin', async () => {
  const { enricher, sites, stored } = setup();
  sites.get('http://one.test').profilerBase = 'https://remote.example/admin';
  stored.get('http://one.test').link = 'https://remote.example/_profiler/aa0001';
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    return new Response('<p>exception</p>', { headers: { 'content-type': 'text/html' } });
  };
  assert.equal(await enricher.fetchExceptionHtml('aa0001', 'http://one.test'), '<p>exception</p>');
  assert.equal(await enricher.fetchExceptionHtml('../private', 'http://one.test'), null);
  assert.equal(await enricher.fetchExceptionHtml('aa0001', 'http://unknown.test'), null);
  assert.deepEqual(urls, ['http://one.test/_profiler/aa0001?panel=exception']);
});

for (const action of ['disable', 'clear']) {
  test(`does not return stale exception HTML after ${action}`, async () => {
    const fixture = setup();
    let respond;
    let requests = 0;
    globalThis.fetch = () => {
      requests += 1;
      return new Promise((resolve) => {
        respond = resolve;
      });
    };
    const pending = fixture.enricher.fetchExceptionHtml('aa0001', 'http://one.test');
    const duplicate = fixture.enricher.fetchExceptionHtml('aa0001', 'http://one.test');
    await tick();
    assert.equal(requests, 1);
    if (action === 'disable') {
      fixture.disable('http://one.test');
    } else {
      fixture.clear();
    }
    respond(new Response('<p>exception</p>', { headers: { 'content-type': 'text/html' } }));
    assert.equal(await pending, null);
    assert.equal(await duplicate, null);
  });
}

// Symfony saves a profile on kernel.terminate, after the response: reading
// it as soon as the headers arrive can find no profile yet.
test('gives Symfony time to save the profile before reading its toolbar', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const origin = 'http://one.test';
  const page = { token: 'aa0001', origin, source: 'observed', type: 'main_frame', toolbarHtml: null, summary: null };
  let onEntry;
  const fetched = [];
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return new Response('<div class="sf-toolbar"></div>', { headers: { 'content-type': 'text/html' } });
  };
  createEnricher({
    sites: {
      load: async () => {},
      get: () => ({ origin, enabled: true, profilerBase: origin, hideToolbar: true }),
      subscribe() {},
    },
    history: {
      generation: () => '0',
      get: async () => page,
      patch: async (_, fields) => ({ ...page, ...fields }),
      subscribe: (fn) => {
        onEntry = fn;
      },
    },
  }).install();
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
    }
  };
  onEntry(page);
  await settle();
  assert.deepEqual(fetched, []);
  t.mock.timers.tick(500);
  await settle();
  assert.deepEqual(fetched, ['http://one.test/_wdt/aa0001']);
});
