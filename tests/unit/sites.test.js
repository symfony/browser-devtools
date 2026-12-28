import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

let stored;
let writes;
let failReads;
let onChanged;
globalThis.chrome = {
  runtime: { getManifest: () => ({ permissions: [] }) },
  storage: {
    local: {
      get: async (key) => {
        if (failReads > 0) {
          failReads -= 1;
          throw new Error('storage unavailable');
        }
        return { [key]: stored };
      },
      set: async (items) => {
        stored = structuredClone(items.sites);
        writes.push(structuredClone(items.sites));
      },
    },
    onChanged: {
      addListener: (fn) => {
        onChanged = fn;
      },
    },
  },
};

const { createSites } = await import('../../src/background/sites.js');
const { defaultSite } = await import('../../src/shared/defaults.js');

beforeEach(() => {
  stored = undefined;
  writes = [];
  failReads = 0;
});

test('reads storage again after a failed load', async () => {
  failReads = 1;
  const sites = createSites();
  await assert.rejects(sites.load(), /storage unavailable/);
  assert.deepEqual(await sites.load(), []);
});

test('fills in missing settings and drops what is not a site', async () => {
  stored = {
    'http://app.test': { enabled: true, alerts: null, poll: { enabled: true }, unknown: { setting: 1 } },
    'http://broken.test': 'not a site',
  };
  const sites = createSites();
  await sites.load();
  assert.deepEqual(sites.get('http://app.test'), {
    ...defaultSite('http://app.test'),
    enabled: true,
    poll: { enabled: true },
  });
  assert.equal(sites.get('http://broken.test'), null);
});

test('applies changes from other contexts with the same defaults', async () => {
  const sites = createSites();
  await sites.load();
  onChanged({ sites: { newValue: { 'http://app.test': { enabled: false } } } }, 'local');
  assert.deepEqual(sites.get('http://app.test'), { ...defaultSite('http://app.test'), enabled: false });
});

test('a failing subscriber does not keep the others out of date', async (t) => {
  t.mock.method(console, 'error', () => {});
  const sites = createSites();
  await sites.load();
  const seen = [];
  sites.subscribe(() => {
    throw new Error('broken subscriber');
  });
  sites.subscribe((all) => seen.push(all.length));
  await sites.upsert('http://app.test', { enabled: true });
  assert.deepEqual(seen, [1]);
  assert.equal(console.error.mock.callCount(), 1);
});

test('watches only loopback hosts by default, the ones the manifest grants', async () => {
  const { readFile } = await import('node:fs/promises');
  const { matchesDefaultHost } = await import('../../src/shared/defaults.js');
  for (const host of ['localhost', '127.0.0.1', 'app.localhost']) {
    assert.equal(matchesDefaultHost(host), true, host);
  }
  for (const host of ['app.test', 'app.wip', 'localhost.example.com', 'example.com']) {
    assert.equal(matchesDefaultHost(host), false, host);
  }
  const manifest = JSON.parse(await readFile(new URL('../../src/manifest.base.json', import.meta.url), 'utf8'));
  const granted = [...manifest.host_permissions, ...manifest.content_scripts.flatMap((script) => script.matches)].map(
    (pattern) => new URL(pattern.replace('*.', 'app.')).hostname,
  );
  assert.deepEqual(
    granted.filter((host) => !matchesDefaultHost(host)),
    [],
  );
});

// Any local page can make requests to endless *.localhost names and ports.
test('saves and records a bounded number of discovered sites', async () => {
  const { MAX_DISCOVERED_SITES } = await import('../../src/shared/limits.js');
  const sites = createSites();
  await sites.load();
  for (let i = 0; i < MAX_DISCOVERED_SITES + 10; i += 1) {
    const site = sites.ensure(`http://app${i}.localhost`, `http://app${i}.localhost/sub/_profiler/aa0001`);
    // Past the limit a new site is refused: neither saved nor recorded.
    assert.equal(site?.profilerBase ?? null, i < MAX_DISCOVERED_SITES ? `http://app${i}.localhost/sub` : null);
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(Object.keys(stored).length, MAX_DISCOVERED_SITES);
  // Saved sites still answer.
  assert.equal(sites.ensure('http://app0.localhost')?.origin, 'http://app0.localhost');

  // Sites the user adds are not discovered ones.
  await sites.upsert('https://dev.example.com', { enabled: true });
  assert.equal(Object.keys(stored).length, MAX_DISCOVERED_SITES + 1);
});

// storage.onChanged reports each write after it, and the worker may have
// written again meanwhile: its own earlier write must not undo the later one.
test('keeps its later settings when its own earlier writes are reported', async () => {
  const sites = createSites();
  await sites.load();
  sites.ensure('http://one.localhost');
  await sites.upsert('http://two.localhost', { hideToolbar: true });
  assert.equal(writes.length, 2);
  let notified = 0;
  sites.subscribe(() => notified++);
  onChanged({ sites: { newValue: writes[0] } }, 'local');
  assert.deepEqual(
    sites.all().map((site) => site.origin),
    ['http://one.localhost', 'http://two.localhost'],
  );
  onChanged({ sites: { newValue: writes[1] } }, 'local');
  assert.equal(notified, 0);
  assert.deepEqual(
    sites.all().map((site) => [site.origin, site.hideToolbar]),
    [
      ['http://one.localhost', false],
      ['http://two.localhost', true],
    ],
  );
  // A write from elsewhere still applies.
  onChanged({ sites: { newValue: { 'http://three.localhost': { enabled: true } } } }, 'local');
  assert.deepEqual(
    sites.all().map((site) => site.origin),
    ['http://three.localhost'],
  );
});
