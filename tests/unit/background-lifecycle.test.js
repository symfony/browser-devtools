import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const listeners = () => ({ addListener() {} });
let stored;
let readStorage;
let scripts;
let allowed;
let headersListener;
let alarms;
let checked;
let notifications;
let clickListener;
let opened;
let sessionRules;
let tabLookups;
let privateTabs;
let ruleUpdates;
let scriptUpdates;
const api = {
  notifications: {
    create: (id, options) => notifications.push({ id, ...options }),
    clear: async () => true,
    onClicked: {
      addListener(fn) {
        clickListener = fn;
      },
    },
  },
  tabs: {
    create: async ({ url }) => opened.push(url),
    get: async (tabId) => {
      tabLookups.push(tabId);
      if (privateTabs.has(tabId)) {
        return { id: tabId, incognito: true };
      }
      if (tabId === 404) {
        throw new Error('No tab with id: 404');
      }
      return { id: tabId, incognito: false };
    },
    onRemoved: listeners(),
  },
  declarativeNetRequest: {
    getSessionRules: async () => structuredClone(sessionRules),
    updateSessionRules: async ({ removeRuleIds, addRules }) => {
      ruleUpdates += 1;
      sessionRules = sessionRules.filter((rule) => !removeRuleIds.includes(rule.id)).concat(addRules);
    },
  },
  alarms: {
    get: async (name) => alarms.get(name),
    create: (name, info) => alarms.set(name, { name, ...info }),
    clear: async (name) => alarms.delete(name),
    onAlarm: listeners(),
  },
  runtime: {
    getManifest: () => ({ permissions: [] }),
    getURL: (path) => `chrome-extension://test/${path.replace(/^\//, '')}`,
  },
  storage: {
    local: {
      get: () => readStorage(),
      set: async (data) => {
        stored = data.sites;
      },
    },
    onChanged: listeners(),
  },
  permissions: {
    contains: async ({ origins }) => {
      checked.push(...origins);
      return allowed;
    },
    onAdded: listeners(),
    onRemoved: listeners(),
  },
  scripting: {
    getRegisteredContentScripts: async () => [...scripts.values()],
    registerContentScripts: async (items) => {
      for (const script of items) {
        scripts.set(script.id, script);
      }
    },
    updateContentScripts: async (items) => {
      scriptUpdates += 1;
      for (const script of items) {
        scripts.set(script.id, script);
      }
    },
    unregisterContentScripts: async ({ ids }) => {
      for (const id of ids) {
        scripts.delete(id);
      }
    },
  },
  webRequest: {
    onBeforeRequest: listeners(),
    onHeadersReceived: {
      addListener(fn) {
        headersListener = fn;
      },
    },
    onCompleted: listeners(),
    onErrorOccurred: listeners(),
  },
};
globalThis.chrome = api;
const { createSites } = await import('../../src/background/sites.js');
const { createContentScripts } = await import('../../src/background/content-scripts.js');
const { createObserver } = await import('../../src/background/observer.js');
const { createPoller } = await import('../../src/background/poller.js');
const { createAlerts } = await import('../../src/background/alerts.js');
const { rules } = await import('../../src/background/rules-engine.js');
const { rulesForSite } = await import('../../src/background/site-effects.js');

beforeEach(() => {
  stored = {};
  scripts = new Map();
  alarms = new Map();
  checked = [];
  notifications = [];
  opened = [];
  sessionRules = [];
  tabLookups = [];
  privateTabs = new Set();
  ruleUpdates = 0;
  scriptUpdates = 0;
  allowed = true;
  readStorage = async () => ({ sites: stored });
});

test('waits for saved disabled settings before recording a cold-start request', async () => {
  let finish;
  readStorage = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const sites = createSites();
  const entries = [];
  createObserver({ sites, history: { upsert: async (entry) => entries.push(entry) } }).install();
  const load = sites.load();
  assert.equal(sites.isWatched('http://app.localhost'), false);
  headersListener({ url: 'http://app.localhost/', responseHeaders: [{ name: 'X-Debug-Token', value: 'aa0001' }] });
  finish({ sites: { 'http://app.localhost': { origin: 'http://app.localhost', enabled: false } } });
  await load;
  await Promise.resolve();
  assert.deepEqual(entries, []);
  assert.deepEqual(stored, {});
});

test('registers optional hosts and withdraws scripts on disable or permission loss', async () => {
  const sites = createSites();
  await sites.load();
  await sites.upsert('https://dev.example.com', { enabled: true });
  const content = createContentScripts({ sites });
  await content.sync();
  assert.equal(scripts.size, 2);
  assert.deepEqual(scripts.get('custom-hide-toolbar').matches, ['https://dev.example.com/*']);
  assert.deepEqual(scripts.get('custom-profiler-frame').matches, ['https://dev.example.com/*_profiler/*']);
  await sites.upsert('https://dev.example.com', { enabled: false });
  await content.sync();
  assert.equal(scripts.size, 0);
  await sites.upsert('https://dev.example.com', { enabled: true });
  await content.sync();
  allowed = false;
  await content.sync();
  assert.equal(scripts.size, 0);
});

test('does not duplicate static content scripts on default hosts', async () => {
  const sites = createSites();
  await sites.load();
  await sites.upsert('http://app.localhost', { enabled: true });
  await createContentScripts({ sites }).sync();
  assert.equal(scripts.size, 0);
});

test('ignores a profiler link that points to another host', async () => {
  const sites = createSites();
  await sites.load();
  const entries = [];
  createObserver({ sites, history: { upsert: async (entry) => entries.push(entry) } }).install();
  headersListener({
    url: 'http://app.localhost/',
    responseHeaders: [
      { name: 'X-Debug-Token', value: 'aa0001' },
      { name: 'X-Debug-Token-Link', value: 'https://evil.example/_profiler/aa0001' },
    ],
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].link, null);
  assert.equal(sites.get('http://app.localhost').profilerBase, null);
});

test('keeps the background poll alarm only while a site polls', async () => {
  const sites = createSites();
  await sites.load();
  createPoller({ sites, history: {} }).install();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(alarms.size, 0);
  // A site whose profile links were refused polls its origin's profiler.
  await sites.upsert('http://app.test', { poll: { enabled: true } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(alarms.get('poll')?.periodInMinutes, 0.5);
  await sites.upsert('http://app.test', { poll: { enabled: false } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(alarms.size, 0);
});

test('updates a poll alarm left with another period by a previous version', async () => {
  alarms.set('poll', { name: 'poll', periodInMinutes: 5 });
  const sites = createSites();
  await sites.load();
  await sites.upsert('http://app.test', { profilerBase: 'http://app.test', poll: { enabled: true } });
  createPoller({ sites, history: {} }).install();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(alarms.get('poll')?.periodInMinutes, 0.5);
});

test('checks site permissions without the port, which Firefox rejects in match patterns', async () => {
  const sites = createSites();
  await sites.load();
  await sites.upsert('https://dev.example.com:8443', { enabled: true });
  await createContentScripts({ sites }).sync();
  assert.deepEqual(checked, ['https://dev.example.com/*']);
});

test('notifies a server error once, and opens its profile after a worker restart', async () => {
  const sites = createSites();
  await sites.load();
  await sites.upsert('http://app.test', { enabled: true });
  let notify;
  const stored500 = {
    token: 'aa0001',
    source: 'observed',
    status: 500,
    origin: 'http://app.test',
    link: 'http://app.test/_profiler/aa0001',
    url: 'http://app.test/checkout',
    method: 'GET',
  };
  const history = {
    subscribe: (fn) => {
      notify = fn;
    },
    get: async (token) => (token === 'aa0001' ? stored500 : null),
  };
  createAlerts({ sites, history }).install();
  notify(stored500, null);
  notify({ ...stored500, summary: {} }, stored500);
  notify({ ...stored500, exception: {} }, { ...stored500, summary: {} });
  // A burst of failures from the same site shows one notification.
  notify({ ...stored500, token: 'aa0002', url: `http://app.test/${'x'.repeat(500)}` }, null);
  assert.deepEqual(
    notifications.map((n) => n.id),
    ['http://app.test|aa0001'],
  );
  await clickListener('http://app.test|aa0001');
  assert.deepEqual(opened, ['http://app.test/_profiler/aa0001']);
});

// Without a trusted X-Debug-Token-Link, the profiler is at the site's root,
// as the panel and the popup assume.
test('notifies a server error whose profile link was refused', async () => {
  const sites = createSites();
  await sites.load();
  await sites.upsert('http://app.test', { enabled: true });
  let notify;
  const failed = { token: 'aa0003', source: 'observed', status: 502, origin: 'http://app.test', link: null };
  createAlerts({
    sites,
    history: {
      subscribe: (fn) => {
        notify = fn;
      },
      get: async () => failed,
    },
  }).install();
  notify(failed, null);
  assert.equal(notifications.at(-1)?.id, 'http://app.test|aa0003');
  await clickListener('http://app.test|aa0003');
  assert.equal(opened.at(-1), 'http://app.test/_profiler/aa0003');
});

test('does not register notification listeners or history subscriptions when notifications are unavailable', () => {
  const previous = api.notifications;
  try {
    delete api.notifications;
    let subscribed = false;
    assert.doesNotThrow(() =>
      createAlerts({
        sites: {},
        history: {
          subscribe() {
            subscribed = true;
          },
        },
      }).install(),
    );
    assert.equal(subscribed, false);
  } finally {
    api.notifications = previous;
  }
});

test('redirects toolbar requests under a profiler mount prefix', async () => {
  const site = {
    origin: 'http://app.test',
    enabled: true,
    hideToolbar: true,
    profilerBase: 'http://app.test/admin',
  };
  await rules.sync([[site.origin, rulesForSite(site)]]);
  assert.deepEqual(sessionRules.map((rule) => rule.condition.urlFilter).sort(), [
    '|http://app.test/admin/_wdt/',
    '|http://app.test/admin/_wdt/',
  ]);
  const stylesheetRules = sessionRules.filter((rule) => rule.condition.resourceTypes.includes('stylesheet'));
  assert.equal(stylesheetRules.length, 1);
  assert.equal(stylesheetRules[0].action.redirect.extensionPath, '/blank.css');
  await rules.sync([[site.origin, rulesForSite({ ...site, hideToolbar: false })]]);
  assert.deepEqual(sessionRules, []);
});

// A worker wakes often, and its session rules survive: it changes none of them
// when the settings did not change.
test('changes only the network rules that differ from the ones in place', async () => {
  const site = { origin: 'http://app.test', enabled: true, hideToolbar: true, profilerBase: null };
  const other = { ...site, origin: 'http://other.test' };
  const sync = (all) => rules.sync(all.map((item) => [item.origin, rulesForSite(item)]));
  await sync([site, other]);
  assert.equal(ruleUpdates, 1);
  assert.equal(sessionRules.length, 4);
  await sync([site, other]);
  assert.equal(ruleUpdates, 1);
  await sync([site]);
  assert.equal(ruleUpdates, 2);
  assert.deepEqual([...new Set(sessionRules.map((rule) => rule.condition.initiatorDomains[0]))], ['app.test']);
  await sync([]);
  await sync([]);
  assert.equal(ruleUpdates, 3);
  assert.deepEqual(sessionRules, []);
});

test('leaves the content scripts registered when their sites did not change', async () => {
  stored = { 'https://dev.example.com': { origin: 'https://dev.example.com', enabled: true } };
  const sites = createSites();
  await sites.load();
  const contentScripts = createContentScripts({ sites });
  await contentScripts.sync();
  await contentScripts.sync();
  assert.equal(scripts.size, 2);
  assert.equal(scriptUpdates, 0);
});

test('refuses malformed response tokens before creating a watched site', async () => {
  const sites = createSites();
  await sites.load();
  const entries = [];
  createObserver({ sites, history: { upsert: async (entry) => entries.push(entry) } }).install();
  for (const token of ['../../private', 'a'.repeat(65), 'aa0001?next=1', 'short']) {
    headersListener({ url: 'http://app.test/', responseHeaders: [{ name: 'X-Debug-Token', value: token }] });
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(entries, []);
  assert.deepEqual(sites.all(), []);
});

test('does not append poll results after site disable or history invalidation', async () => {
  const previousFetch = globalThis.fetch;
  try {
    for (const invalidate of ['disable', 'clear']) {
      const sites = createSites();
      await sites.load();
      const origin = 'http://app.test';
      await sites.upsert(origin, { profilerBase: origin, poll: { enabled: true }, enabled: true });
      const entries = [];
      let generation = '0';
      const history = {
        generation: () => generation,
        get: async () => null,
        upsert: async (entry, guard) => {
          if (guard.generation !== generation) {
            return null;
          }
          entries.push(entry);
          return entry;
        },
      };
      let respond;
      globalThis.fetch = () =>
        new Promise((resolve) => {
          respond = resolve;
        });
      const poller = createPoller({ sites, history });
      poller.install();
      const pending = poller.pollSite(sites.get(origin));
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (invalidate === 'disable') {
        await sites.upsert(origin, { enabled: false });
      } else {
        generation = '1';
      }
      respond(
        new Response('<tr><td><a href="/_profiler/aa0001">token</a></td><td>200</td><td>GET</td><td>/</td></tr>', {
          headers: { 'content-type': 'text/html' },
        }),
      );
      assert.equal(await pending, 0);
      assert.deepEqual(entries, []);
    }
  } finally {
    globalThis.fetch = previousFetch;
  }
});

// The profiler keeps profiles longer than the history does: one past its age
// limit would be stored and pruned again on every poll.
test('skips polled profiles older than the history keeps', async () => {
  const previousFetch = globalThis.fetch;
  try {
    const sites = createSites();
    await sites.load();
    const origin = 'http://app.test';
    await sites.upsert(origin, { poll: { enabled: true }, enabled: true });
    const stored = [];
    const history = {
      generation: () => '0',
      get: async () => null,
      upsert: async (entry) => {
        stored.push(entry.token);
        return entry;
      },
    };
    const row = (token, when) =>
      `<tr><td><a href="/_profiler/${token}">${token}</a></td><td>200</td><td>GET</td><td>/</td><td><time datetime="${new Date(when).toISOString()}">x</time></td></tr>`;
    globalThis.fetch = async () =>
      new Response(row('aa0001', Date.now() - 60_000) + row('aa0002', Date.now() - 8 * 24 * 60 * 60 * 1000), {
        headers: { 'content-type': 'text/html' },
      });
    assert.equal(await createPoller({ sites, history }).pollSite(sites.get(origin)), 1);
    assert.deepEqual(stored, ['aa0001']);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('revalidates legacy profiler bases before constructing fallback profile links', async () => {
  const sites = createSites();
  await sites.load();
  await sites.upsert('http://app.test', { enabled: true, profilerBase: 'https://remote.example/admin' });
  const entries = [];
  createObserver({ sites, history: { upsert: async (entry) => entries.push(entry) } }).install();
  headersListener({
    url: 'http://app.test/',
    responseHeaders: [{ name: 'X-Debug-Token', value: 'aa0001' }],
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].link, 'http://app.test/_profiler/aa0001');
});

test('records nothing from a private window', async () => {
  const sites = createSites();
  await sites.load();
  const entries = [];
  createObserver({ sites, history: { upsert: async (entry) => entries.push(entry) } }).install();
  headersListener({
    url: 'http://app.localhost/',
    incognito: true,
    responseHeaders: [{ name: 'X-Debug-Token', value: 'aa0001' }],
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(entries, []);
  assert.deepEqual(stored, {});
});

// The user can take the access back from the browser's own settings.
test('polls a profiler only while the site access is still granted', async () => {
  const previousFetch = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return new Response('', { headers: { 'content-type': 'text/html' } });
  };
  try {
    const sites = createSites();
    await sites.load();
    const origin = 'https://dev.example.com:8443';
    await sites.upsert(origin, { enabled: true, profilerBase: origin, poll: { enabled: true } });
    const history = { generation: () => '0', get: async () => null, upsert: async (entry) => entry };
    const poller = createPoller({ sites, history });
    allowed = false;
    assert.equal(await poller.pollSite(sites.get(origin)), 0);
    assert.deepEqual(fetched, []);
    assert.deepEqual(checked, ['https://dev.example.com/*']);
    allowed = true;
    await poller.pollSite(sites.get(origin));
    assert.equal(fetched.length, 1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

// Any page can make a local server answer for endless *.localhost names.
test('records nothing from a new local site past the limit of saved sites', async () => {
  const { MAX_DISCOVERED_SITES } = await import('../../src/shared/limits.js');
  stored = Object.fromEntries(
    Array.from({ length: MAX_DISCOVERED_SITES }, (_, i) => [`http://app${i}.localhost`, { enabled: true }]),
  );
  const sites = createSites();
  await sites.load();
  const entries = [];
  createObserver({ sites, history: { upsert: async (entry) => entries.push(entry) } }).install();
  for (const url of ['http://app0.localhost/', 'http://flood1.localhost/']) {
    headersListener({
      url,
      type: 'xmlhttprequest',
      tabId: 1,
      requestId: url,
      timeStamp: 1,
      statusCode: 200,
      responseHeaders: [{ name: 'X-Debug-Token', value: 'aa0001' }],
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    entries.map((entry) => entry.origin),
    ['http://app0.localhost'],
  );
});

// Safari may run the extension in a private window whatever the manifest says,
// and may leave out whether a request is private: the tab tells.
test('asks the tab whether it is private when the request does not say', async (t) => {
  t.mock.method(api.runtime, 'getManifest', () => ({ permissions: [], browser_specific_settings: { safari: {} } }));
  const sites = createSites();
  await sites.load();
  const entries = [];
  createObserver({ sites, history: { upsert: async (entry) => entries.push(entry) } }).install();
  privateTabs.add(5);
  // -1: a request outside any tab, such as a service worker's.
  for (const tabId of [5, 404, 1, 1, -1]) {
    headersListener({
      url: `http://app.localhost/${tabId}`,
      type: 'xmlhttprequest',
      tabId,
      requestId: String(Math.random()),
      timeStamp: 1,
      statusCode: 200,
      responseHeaders: [{ name: 'X-Debug-Token', value: `aa000${entries.length}${Math.abs(tabId)}` }],
    });
  }
  // A request that says it is not private needs no lookup.
  headersListener({
    url: 'http://app.localhost/firefox',
    type: 'xmlhttprequest',
    tabId: 7,
    incognito: false,
    requestId: 'firefox',
    timeStamp: 1,
    statusCode: 200,
    responseHeaders: [{ name: 'X-Debug-Token', value: 'bb0007' }],
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(entries.map((entry) => entry.tabId).sort(), [1, 1, 7]);
  // One lookup per tab; a tab that cannot be read, or none, counts as private.
  assert.deepEqual(tabLookups, [5, 404, 1]);
});

test('answers messages once settings load, even when applying them fails', async () => {
  const { createReadiness } = await import('../../src/background/readiness.js');
  let syncs = 0;
  const ready = createReadiness({
    sites: { load: async () => [] },
    siteEffects: {
      sync: async () => {
        syncs += 1;
        throw new Error('rule refused');
      },
    },
  });
  const warn = console.error;
  console.error = () => {};
  try {
    await ready();
    await ready();
    await new Promise((resolve) => setTimeout(resolve));
    await ready();
  } finally {
    console.error = warn;
  }
  // Each message tries the effects again, without failing.
  assert.ok(syncs >= 2);
});
