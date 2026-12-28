import assert from 'node:assert/strict';
import { test } from 'node:test';

const session = new Map();
const badges = new Map();
const listeners = () => ({ addListener() {} });
globalThis.chrome = {
  runtime: { getManifest: () => ({}) },
  storage: {
    session: {
      get: async (key) => (session.has(key) ? { [key]: session.get(key) } : {}),
      set: async (items) => {
        for (const [key, value] of Object.entries(items)) {
          session.set(key, value);
        }
      },
      remove: async (key) => session.delete(key),
    },
  },
  action: {
    setIcon: async () => {},
    setTitle: async () => {},
    setBadgeText: async ({ tabId, text }) => badges.set(tabId, { ...badges.get(tabId), text }),
    setBadgeBackgroundColor: async ({ tabId, color }) => badges.set(tabId, { ...badges.get(tabId), color }),
    setBadgeTextColor: async () => {},
  },
  tabs: {
    onUpdated: {
      listeners: new Set(),
      addListener(fn) {
        this.listeners.add(fn);
      },
      removeListener(fn) {
        this.listeners.delete(fn);
      },
      hasListener(fn) {
        return this.listeners.has(fn);
      },
    },
    onRemoved: listeners(),
    // Tab 7 shows the app; tab 8 has moved on to another website.
    get: async (tabId) => ({ id: tabId, url: tabId === 8 ? 'https://other.example/' : 'http://app.localhost/page' }),
  },
};
// Any drawing call succeeds: the test reads the badge, not the image.
globalThis.OffscreenCanvas = class {
  getContext() {
    return new Proxy({}, { get: () => () => ({}) });
  }
};
globalThis.Path2D = class {};

const { createIcon } = await import('../../src/background/icon.js');

const ORIGIN = 'http://app.localhost';
const request = (id, startedAt, type = 'xmlhttprequest', status = 200) => ({
  id,
  origin: ORIGIN,
  url: `${ORIGIN}/${id}`,
  tabId: 7,
  type,
  status,
  startedAt,
  headersMs: 10,
  source: 'observed',
});

test('counts the page requests again when the worker wakes up in the middle of a page', async () => {
  const entries = [];
  const history = {
    subscribe() {},
    list: async ({ origin, tabId, since }) =>
      entries.filter((entry) => entry.origin === origin && entry.tabId === tabId && entry.startedAt >= since),
  };
  const observe = (icon, entry) => {
    entries.unshift(entry);
    icon.observe(entry, null);
  };

  const before = createIcon({ history, sites: null });
  observe(before, request('old', 500));
  observe(before, request('page', 1000, 'main_frame', 302));
  observe(before, request('failed', 1100, 'xmlhttprequest', 500));
  assert.deepEqual(badges.get(7), { text: '2', color: '#c5221f' });

  // A new worker starts with no tab state.
  const after = createIcon({ history, sites: null });
  observe(after, request('next', 2000));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(badges.get(7), { text: '3', color: '#525866' });
});

// A woken worker knows nothing of its tabs: one may show another site now,
// or a page of another origin calling the app's API.
test("paints a woken tab only while it shows the request's site", async () => {
  let onEntry;
  const elsewhere = { ...request('late', 3000), tabId: 8 };
  const history = {
    subscribe: (fn) => {
      onEntry = fn;
    },
    list: async () => [elsewhere],
  };
  const icon = createIcon({ history, sites: null });
  icon.install();
  icon.observe(elsewhere, null);
  await onEntry({ ...elsewhere, summary: { level: 'red' } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(badges.has(8), false);
});

test('asks a profiler once whether the panel can embed it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fetched = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    fetched.push(url);
    return new Response(null, { headers: { 'X-Frame-Options': 'DENY' } });
  });
  const history = { subscribe() {}, list: async () => [] };
  const site = { origin: ORIGIN, enabled: true };
  const icon = createIcon({ history, sites: null });
  const titles = [];
  t.mock.method(chrome.action, 'setTitle', async ({ title }) => titles.push(title));

  for (const token of ['aa0001', 'aa0002']) {
    icon.observe({ ...request(token, 3000, 'main_frame'), token }, site);
    t.mock.timers.tick(500);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(fetched, [`${ORIGIN}/_profiler/aa0001`]);
  assert.match(titles.at(-1), /X-Frame-Options/);
});

test('listens to tab updates only while a tab shows a state', async () => {
  chrome.tabs.onUpdated.listeners.clear();
  const history = { subscribe() {}, list: async () => [] };
  const icon = createIcon({ history, sites: null });
  icon.install();
  assert.equal(chrome.tabs.onUpdated.listeners.size, 0);
  icon.observe(request('page', 4000, 'main_frame'), null);
  assert.equal(chrome.tabs.onUpdated.listeners.size, 1);
  const [restore] = chrome.tabs.onUpdated.listeners;
  restore(7, { status: 'complete' }, { url: 'https://elsewhere.test/' });
  assert.equal(chrome.tabs.onUpdated.listeners.size, 0);
});
