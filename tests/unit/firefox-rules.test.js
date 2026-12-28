import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from '../../scripts/build.js';

const ROOT = 'moz-extension://test/';
let out;
let rules;
let listener;
let filter;
let options;

before(async () => {
  out = await mkdtemp(path.join(tmpdir(), 'firefox-rules-'));
  const dist = await build('firefox', { out });
  globalThis.browser = {
    runtime: { getManifest: () => ({}), getURL: (file) => `${ROOT}${file.replace(/^\//, '')}` },
    webRequest: {
      onBeforeRequest: {
        addListener(fn, urls, extra) {
          [listener, filter, options] = [fn, urls, extra];
        },
      },
    },
  };
  ({ rules } = await import(pathToFileURL(path.join(dist, 'background/rules-engine.js')).href));
  rules.install();
});

after(() => rm(out, { recursive: true, force: true }));

test('blocks only toolbar requests, not every request of the browser', () => {
  assert.deepEqual(filter, { urls: ['*://*/*_wdt/*'] });
  assert.deepEqual(options, ['blocking']);
});

test('redirects the toolbar of relocated sites to empty resources', async () => {
  const request = (url, originUrl = 'http://app.test/') => listener({ url, originUrl });
  assert.equal(request('http://app.test/_wdt/aa0001'), undefined);

  await rules.sync([['http://app.test', { blockWdt: true }]]);
  assert.deepEqual(request('http://app.test/_wdt/aa0001'), { redirectUrl: `${ROOT}blank.html` });
  assert.deepEqual(request('http://app.test/admin/_wdt/styles'), { redirectUrl: `${ROOT}blank.css` });
  assert.equal(request('http://other.test/_wdt/aa0001'), undefined);
  // The panel loads the toolbar itself to summarize a profile.
  assert.equal(request('http://app.test/_wdt/aa0001', `${ROOT}devtools/panel.html`), undefined);
  // Other websites must not learn that the extension is installed.
  assert.equal(request('http://app.test/_wdt/aa0001', 'https://evil.example/'), undefined);

  await rules.sync([['http://app.test', { blockWdt: false }]]);
  assert.equal(request('http://app.test/_wdt/aa0001'), undefined);
});
