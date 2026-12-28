import assert from 'node:assert/strict';
import { test } from 'node:test';

let connect;
const listeners = () => ({ addListener() {} });
const api = {
  runtime: {
    id: 'test',
    getManifest: () => ({ permissions: [] }),
    getURL: () => 'chrome-extension://test/',
    onMessage: listeners(),
    onConnect: {
      addListener: (fn) => {
        connect = fn;
      },
    },
  },
};
const { createHub } = await import('../../src/background/hub.js');

// A panel port that says which site its tab shows, as the panel does on connect.
function panelPort(messages, origin = 'http://app.test', onDisconnect = listeners()) {
  let receive = () => {};
  const port = {
    name: 'panel:7',
    sender: { id: 'test', url: 'chrome-extension://test/devtools/panel.html' },
    onDisconnect,
    onMessage: {
      addListener: (fn) => {
        receive = fn;
      },
    },
    postMessage: (message) => messages.push(message),
    disconnect() {},
    watch: (next) => receive({ type: 'watch', origin: next }),
  };
  connect(port);
  port.watch(origin);
  return port;
}

test('replays mutations made while a panel initial snapshot is pending', async () => {
  let updated;
  let removed;
  let finish;
  const messages = [];
  const history = {
    list: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    subscribe: (fn) => {
      updated = fn;
    },
    subscribeRemovals: (fn) => {
      removed = fn;
    },
  };
  const sites = { all: () => [], subscribe() {} };
  createHub({ api, sites, history, ready: async () => {} }).install();
  panelPort(messages);
  await new Promise((resolve) => setTimeout(resolve, 0));
  updated({ id: 'http://app.test|aa0001', origin: 'http://app.test' });
  removed({ type: 'removed', ids: ['http://app.test|bb0002'] });
  finish([{ id: 'http://app.test|bb0002' }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    messages.map((message) => [message.type, message.entries?.[0].id ?? message.entry?.id ?? message.ids?.[0]]),
    [
      ['history', 'http://app.test|bb0002'],
      ['sites', undefined],
      ['entry', 'http://app.test|aa0001'],
      ['removed', 'http://app.test|bb0002'],
    ],
  );
});

test('streams entries to panels without their raw toolbar fragment', async () => {
  let updated;
  const messages = [];
  const summary = { route: 'home' };
  const history = {
    list: async () => [
      { id: 'http://app.test|aa0001', toolbarHtml: '<div class="sf-toolbar-block"></div>', summary: null },
      { id: 'http://app.test|aa0002', toolbarHtml: null, summary },
    ],
    subscribe: (fn) => {
      updated = fn;
    },
    subscribeRemovals() {},
  };
  const sites = { all: () => [], subscribe() {} };
  createHub({ api, sites, history, ready: async () => {} }).install();
  panelPort(messages);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const stored = { id: 'http://app.test|aa0003', origin: 'http://app.test', toolbarHtml: '<div></div>', summary: null };
  updated(stored);

  assert.deepEqual(
    messages[0].entries.map((entry) => entry.toolbarHtml),
    [null, null],
  );
  assert.equal(messages[0].entries[1].summary, summary);
  assert.equal(messages[2].entry.toolbarHtml, null);
  // The stored entry itself is left untouched.
  assert.equal(stored.toolbarHtml, '<div></div>');
});

test('tells which tabs have their panel open', async () => {
  let onMessage;
  let disconnect;
  const messageApi = { ...api, runtime: { ...api.runtime, onMessage: { addListener: (fn) => (onMessage = fn) } } };
  createHub({
    api: messageApi,
    sites: { all: () => [], subscribe() {} },
    history: { list: async () => [], subscribe() {}, subscribeRemovals() {} },
    ready: async () => {},
  }).install();
  const ask = (tabId) =>
    new Promise((resolve) =>
      onMessage(
        { type: 'panel:open', tabId },
        { id: 'test', url: 'chrome-extension://test/popup/popup.html' },
        (response) => resolve(response.result),
      ),
    );
  panelPort([], 'http://app.test', { addListener: (fn) => (disconnect = fn) });
  assert.equal(await ask(7), true);
  assert.equal(await ask(8), false);
  disconnect();
  assert.equal(await ask(7), false);
});

test('forgets a site with its history and the host access granted for it', async () => {
  let onMessage;
  const removed = [];
  const cleared = [];
  let remaining = [];
  createHub({
    api: {
      ...api,
      runtime: { ...api.runtime, onMessage: { addListener: (fn) => (onMessage = fn) } },
      permissions: { remove: async ({ origins }) => removed.push(...origins) },
    },
    sites: { all: () => remaining, remove: async () => {}, subscribe() {} },
    history: { clear: async (origin) => cleared.push(origin), subscribe() {}, subscribeRemovals() {} },
    enricher: { cancel() {} },
    poller: { cancel() {} },
    siteEffects: { sync: async () => {} },
    ready: async () => {},
  }).install();
  const forget = (origin) =>
    new Promise((resolve) =>
      onMessage(
        { type: 'sites:remove', origin },
        { id: 'test', url: 'chrome-extension://test/options/options.html' },
        resolve,
      ),
    );

  await forget('https://dev.example.com');
  // Another port of the same host keeps the access; default hosts always do.
  remaining = [{ origin: 'http://staging.example.com:8080' }];
  await forget('http://staging.example.com');
  remaining = [];
  await forget('http://app.localhost:8000');

  assert.deepEqual(cleared, ['https://dev.example.com', 'http://staging.example.com', 'http://app.localhost:8000']);
  assert.deepEqual(removed, ['https://dev.example.com/*']);
});

test('streams to a panel only the history of the site its tab shows', async () => {
  let updated;
  const asked = [];
  const messages = [];
  const history = {
    list: async (options) => {
      asked.push(options);
      return [{ id: `${options.origin}|aa0001`, origin: options.origin }];
    },
    subscribe: (fn) => {
      updated = fn;
    },
    subscribeRemovals() {},
  };
  createHub({ api, sites: { all: () => [], subscribe() {} }, history, ready: async () => {} }).install();
  const port = panelPort(messages);
  await new Promise((resolve) => setTimeout(resolve, 0));
  updated({ id: 'http://other.test|bb0001', origin: 'http://other.test' });
  updated({ id: 'http://app.test|aa0002', origin: 'http://app.test' });
  port.watch('http://other.test');
  await new Promise((resolve) => setTimeout(resolve, 0));
  updated({ id: 'http://app.test|aa0003', origin: 'http://app.test' });

  assert.deepEqual(asked, [{ origin: 'http://app.test' }, { origin: 'http://other.test' }]);
  assert.deepEqual(
    messages
      .filter((message) => message.type !== 'sites')
      .map((message) => message.entries?.[0].id ?? message.entry.id),
    ['http://app.test|aa0001', 'http://app.test|aa0002', 'http://other.test|aa0001'],
  );
});

test('keeps a panel connected when a snapshot it no longer waits for fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  const reads = [];
  const messages = [];
  const history = {
    list: ({ origin }) =>
      new Promise((resolve, reject) => {
        reads.push({ origin, resolve, reject });
      }),
    subscribe() {},
    subscribeRemovals() {},
  };
  createHub({ api, sites: { all: () => [], subscribe() {} }, history, ready: async () => {} }).install();
  let disconnected = false;
  const port = panelPort(messages);
  port.disconnect = () => {
    disconnected = true;
  };
  await new Promise((resolve) => setTimeout(resolve, 0));
  port.watch('http://other.test');
  await new Promise((resolve) => setTimeout(resolve, 0));
  reads[0].reject(new Error('read failed'));
  reads[1].resolve([{ id: 'http://other.test|aa0001', origin: 'http://other.test' }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(disconnected, false);
  assert.equal(messages[0].origin, 'http://other.test');
});

// A popup lists up to a hundred entries: their toolbar fragments, tens of
// kilobytes each, stay in the worker until a summary needs one.
test('lists history without raw toolbar fragments', async () => {
  let onMessage;
  createHub({
    api: { ...api, runtime: { ...api.runtime, onMessage: { addListener: (fn) => (onMessage = fn) } } },
    sites: { all: () => [], subscribe() {} },
    history: {
      list: async () => [{ id: 'http://app.test|aa0001', origin: 'http://app.test', toolbarHtml: '<div></div>' }],
      subscribe() {},
      subscribeRemovals() {},
    },
    ready: async () => {},
  }).install();
  const response = await new Promise((resolve) =>
    onMessage(
      { type: 'history:list', origin: 'http://app.test' },
      { id: 'test', url: 'chrome-extension://test/popup/popup.html' },
      resolve,
    ),
  );
  assert.equal(response.ok, true);
  assert.equal(response.result[0].toolbarHtml, null);
});

// A hub whose one-shot messages the test sends as the given page or tab.
function messageHub(overrides = {}) {
  let onMessage;
  const calls = [];
  createHub({
    api: {
      ...api,
      runtime: { ...api.runtime, onMessage: { addListener: (fn) => (onMessage = fn) } },
      permissions: { contains: async ({ origins }) => origins[0] === 'http://granted.test/*' },
      tabs: {
        query: async () => [{ url: 'https://active.test/page' }],
        get: async (tabId) => {
          if (tabId === 9) {
            throw new Error('No tab with id: 9');
          }
          return { url: tabId === 3 ? 'file:///tmp/a.html' : 'http://app.test:8000/x' };
        },
      },
      ...overrides.api,
    },
    sites: {
      all: () => [],
      get: (origin) =>
        ({ 'http://off.localhost': { origin, enabled: false }, 'http://on.localhost': { origin, enabled: true } })[
          origin
        ] ?? null,
      isWatched: () => false,
      upsert: async (origin, patch) => {
        calls.push(['upsert', origin]);
        return { origin, ...patch };
      },
      subscribe() {},
    },
    history: { subscribe() {}, subscribeRemovals() {} },
    enricher: { cancel: (origin) => calls.push(['enricher', origin]) },
    poller: { cancel: (origin) => calls.push(['poller', origin]) },
    siteEffects: { sync: async () => calls.push(['sync']) },
    ready: async () => {},
  }).install();
  const ask = (message, sender = { id: 'test', url: 'chrome-extension://test/options/options.html' }) =>
    new Promise((resolve) => onMessage(message, sender, resolve));
  return { ask, calls };
}

test('changes a site only once its host access is granted', async () => {
  const { ask, calls } = messageHub();
  const refused = await ask({ type: 'sites:upsert', origin: 'http://other.test', patch: { enabled: true } });
  assert.deepEqual(refused, { ok: false, error: 'Site access has not been granted' });
  assert.deepEqual(calls, []);

  const saved = await ask({ type: 'sites:upsert', origin: 'http://granted.test', patch: { enabled: true } });
  assert.deepEqual(saved, { ok: true, result: { origin: 'http://granted.test', enabled: true } });
  // Work started with the previous settings stops before the new ones apply.
  assert.deepEqual(calls, [
    ['enricher', 'http://granted.test'],
    ['poller', 'http://granted.test'],
    ['upsert', 'http://granted.test'],
    ['sync'],
  ]);
});

test('tells a content script the settings of its site only while it is enabled', async () => {
  const { ask } = messageHub();
  const on = { id: 'test', url: 'http://on.localhost/', tab: { id: 1 } };
  assert.deepEqual(await ask({ type: 'site:get', origin: 'http://on.localhost' }, on), {
    ok: true,
    result: { origin: 'http://on.localhost', enabled: true },
  });
  const page = { id: 'test', url: 'http://off.localhost/', tab: { id: 1 } };
  assert.deepEqual(await ask({ type: 'site:get', origin: 'http://off.localhost' }, page), { ok: true, result: null });
  // An extension page sees the settings, to show them.
  assert.deepEqual(await ask({ type: 'site:get', origin: 'http://off.localhost' }), {
    ok: true,
    result: { origin: 'http://off.localhost', enabled: false },
  });
});

test('finds the site a tab shows, or none', async () => {
  const { ask } = messageHub();
  const panel = { id: 'test', url: 'chrome-extension://test/devtools/panel.html' };
  const origin = async (tabId) => (await ask({ type: 'tab:origin', tabId }, panel)).result;
  assert.equal(await origin(2), 'http://app.test:8000');
  // A closed tab shows no site; a file is not a site, which the panel checks.
  assert.equal(await origin(9), null);
  assert.equal(await origin(3), 'null');
});
