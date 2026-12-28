import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { build, merge } from '../../scripts/build.js';

describe('merge', () => {
  test('merges objects deeply', () => {
    assert.deepEqual(merge({ a: { b: 1, c: 2 } }, { a: { c: 3, d: 4 } }), { a: { b: 1, c: 3, d: 4 } });
  });

  test('concatenates arrays without duplicates', () => {
    assert.deepEqual(merge({ p: ['storage', 'alarms'] }, { p: ['alarms', 'notifications'] }), {
      p: ['storage', 'alarms', 'notifications'],
    });
  });

  test('replaces scalars and mismatched types', () => {
    assert.deepEqual(merge({ a: 1, b: [1], c: { x: 1 } }, { a: 2, b: { y: 1 }, c: 'z' }), {
      a: 2,
      b: { y: 1 },
      c: 'z',
    });
  });

  test('does not mutate its arguments', () => {
    const base = { a: { b: 1 } };
    merge(base, { a: { b: 2 } });
    assert.deepEqual(base, { a: { b: 1 } });
  });
});

describe('build', () => {
  let root;

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'browser-devtools-build-'));
    const files = {
      LICENSE: 'MIT',
      'package.json': JSON.stringify({ version: '1.2.3' }),
      'src/manifest.base.json': JSON.stringify({ name: 'Base', permissions: ['storage'] }),
      'src/background/engine.js': 'default',
      'src/background/common.js': 'common',
      'src/notes.md': 'not shipped',
      'platforms/firefox/manifest.json': JSON.stringify({ permissions: ['webRequestBlocking'] }),
      'platforms/firefox/background/engine.js': 'firefox',
      'platforms/chrome/manifest.json': JSON.stringify({ minimum_chrome_version: '138' }),
    };
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), content);
    }
  });

  after(() => rm(root, { recursive: true, force: true }));

  const read = (browser, file) => readFile(path.join(root, 'dist', browser, file), 'utf8');

  test('merges the manifest and stamps the package version', async () => {
    await build('firefox', { root });
    assert.deepEqual(JSON.parse(await read('firefox', 'manifest.json')), {
      name: 'Base',
      permissions: ['storage', 'webRequestBlocking'],
      version: '1.2.3',
    });
  });

  test('a platform file overrides the file at the same path in src/', async () => {
    await build('firefox', { root });
    await build('chrome', { root });
    assert.equal(await read('firefox', 'background/engine.js'), 'firefox');
    assert.equal(await read('chrome', 'background/engine.js'), 'default');
    assert.equal(await read('chrome', 'background/common.js'), 'common');
  });

  test('ships the license but neither source manifests nor markdown', async () => {
    await build('chrome', { root });
    assert.equal(await read('chrome', 'LICENSE'), 'MIT');
    await assert.rejects(read('chrome', 'manifest.base.json'), { code: 'ENOENT' });
    await assert.rejects(read('chrome', 'notes.md'), { code: 'ENOENT' });
  });

  test('names the invalid manifest and leaves the previous package untouched', async () => {
    await build('chrome', { root });
    await writeFile(path.join(root, 'platforms/chrome/manifest.json'), '{ invalid');
    await assert.rejects(build('chrome', { root }), /platforms\/chrome\/manifest\.json/);
    assert.equal(JSON.parse(await read('chrome', 'manifest.json')).minimum_chrome_version, '138');
    await writeFile(
      path.join(root, 'platforms/chrome/manifest.json'),
      JSON.stringify({ minimum_chrome_version: '138' }),
    );
  });

  test('rejects an unknown browser', async () => {
    await assert.rejects(build('opera', { root }), /Unknown browser: opera/);
  });
});

// Firefox warns about use_dynamic_url; Chrome needs it, its extension ids
// being the same on every install, which a page could probe.
test('hides the extension id behind a dynamic url in Chrome only', async () => {
  const resources = {};
  for (const browser of ['chrome', 'firefox', 'safari']) {
    const out = await mkdtemp(path.join(tmpdir(), 'build-'));
    await build(browser, { out });
    const manifest = JSON.parse(await readFile(path.join(out, browser, 'manifest.json'), 'utf8'));
    resources[browser] = manifest.web_accessible_resources.map((entry) => entry.use_dynamic_url ?? false);
    await rm(out, { recursive: true, force: true });
  }
  assert.deepEqual(resources, { chrome: [true], firefox: [false], safari: [false] });
});

// Requests from private windows must not outlive them in the history.
test('keeps every browser out of private windows', async () => {
  const incognito = {};
  for (const browser of ['chrome', 'firefox', 'safari']) {
    const out = await mkdtemp(path.join(tmpdir(), 'build-'));
    await build(browser, { out });
    incognito[browser] = JSON.parse(await readFile(path.join(out, browser, 'manifest.json'), 'utf8')).incognito;
    await rm(out, { recursive: true, force: true });
  }
  assert.deepEqual(incognito, { chrome: 'not_allowed', firefox: 'not_allowed', safari: 'not_allowed' });
});
