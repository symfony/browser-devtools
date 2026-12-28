import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  editorLink,
  profilerBaseFromLink,
  profileUrl,
  searchUrl,
  siteProfilerBase,
  trustedLink,
  wdtUrl,
} from '../../src/profiler/client.js';

describe('trustedLink', () => {
  const request = 'https://app.test/cart';

  test('keeps a profiler link on the exact origin of the request', () => {
    assert.equal(trustedLink('https://app.test/_profiler/2a4f1c', request), 'https://app.test/_profiler/2a4f1c');
    assert.equal(
      trustedLink('https://app.test/admin/_profiler/2a4f1c', request),
      'https://app.test/admin/_profiler/2a4f1c',
    );
    assert.equal(trustedLink('http://app.test:8000/admin/_profiler/2a4f1c', request), null);
    assert.equal(trustedLink('https://app.test:444/_profiler/2a4f1c', request), null);
    assert.equal(trustedLink('https://user:pass@app.test/_profiler/2a4f1c', request), null);
    assert.equal(trustedLink('https://app.test/not-a-profiler', request), null);
  });

  test('drops links to another host or another scheme', () => {
    assert.equal(trustedLink('https://evil.example/_profiler/2a4f1c', request), null);
    assert.equal(trustedLink('https://app.test.evil.example/_profiler/2a4f1c', request), null);
    assert.equal(trustedLink('javascript:alert(1)', request), null);
    assert.equal(trustedLink('file:///etc/passwd', request), null);
    assert.equal(trustedLink('/_profiler/2a4f1c', request), null);
    assert.equal(trustedLink(null, request), null);
  });
});

describe('editorLink', () => {
  test('keeps the editor links Symfony renders, path mappings applied', () => {
    for (const href of [
      'phpstorm://open?file=/app/src/Kernel.php&line=12',
      'vscode://file//host/app/src/Kernel.php:12',
      'jetbrains://php-storm/navigate/reference?project=app&path=src/Kernel.php:12',
      'txmt://open?url=file:///app/src/Kernel.php&line=12',
      'cursor://file/app/src/Kernel.php:12',
    ]) {
      assert.equal(editorLink(href), href);
    }
  });

  test('refuses file, web, script and other protocol links', () => {
    for (const href of [
      'ms-msdt:/id PCWDiagnostic',
      'search-ms:query=x&crumb=location:\\\\evil.example\\share',
      'smb://evil.example/share',
      'intent://x#Intent;scheme=x;end',
      'file:///app/src/Kernel.php#L12',
      'http://127.0.0.1:8000/_profiler/open?file=src/Kernel.php&line=12',
      'https://example.com/',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'moz-extension://id/page.html',
      'not a url',
      null,
      `phpstorm://open?file=${'a'.repeat(4096)}`,
    ]) {
      assert.equal(editorLink(href), null, String(href).slice(0, 40));
    }
  });
});

describe('profilerBaseFromLink', () => {
  test('strips the profiler path from X-Debug-Token-Link', () => {
    assert.equal(profilerBaseFromLink('http://127.0.0.1:8000/_profiler/2a4f1c'), 'http://127.0.0.1:8000');
  });

  test('keeps a mount prefix', () => {
    assert.equal(profilerBaseFromLink('https://app.wip/admin/_profiler/2a4f1c'), 'https://app.wip/admin');
  });

  test('returns null without a link', () => {
    assert.equal(profilerBaseFromLink(null), null);
  });
});

describe('url builders', () => {
  const base = 'http://127.0.0.1:8000';

  test('profile with and without panel', () => {
    assert.equal(profileUrl(base, 'abc123'), `${base}/_profiler/abc123`);
    assert.equal(profileUrl(base, 'abc123', 'db'), `${base}/_profiler/abc123?panel=db`);
  });

  test('toolbar fragment and search', () => {
    assert.equal(wdtUrl(base, 'abc123'), `${base}/_wdt/abc123`);
    assert.equal(searchUrl(base), `${base}/_profiler/empty/search/results?limit=20`);
    assert.equal(searchUrl(base, 5), `${base}/_profiler/empty/search/results?limit=5`);
  });
});

test('handles missing site settings for retained historical profiles', () => {
  assert.equal(siteProfilerBase(null), null);
  assert.equal(siteProfilerBase(undefined), null);
  assert.equal(siteProfilerBase(null, 'http://app.localhost'), 'http://app.localhost');
  assert.equal(
    siteProfilerBase({ origin: 'http://app.test', profilerBase: 'https://remote.example' }),
    'http://app.test',
  );
});
