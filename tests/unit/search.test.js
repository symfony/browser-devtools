import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { parseSearchResults, timestamp } from '../../src/profiler/parsers/search.js';

describe('timestamp', () => {
  test('reads the profiler date as local time, and nothing else', () => {
    assert.equal(timestamp('16-Oct-2026 10:14:02'), new Date(2026, 9, 16, 10, 14, 2).getTime());
    assert.equal(timestamp('1-Jan-2026'), new Date(2026, 0, 1).getTime());
    assert.equal(timestamp('16-Foo-2026 10:14:02'), null);
    assert.equal(timestamp(null), null);
  });
});

const html = await readFile(new URL('../fixtures/search-results.html', import.meta.url), 'utf8');

describe('parseSearchResults', () => {
  test('extracts one entry per result row', () => {
    const entries = parseSearchResults(html);
    assert.deepEqual(
      entries.map((e) => e.token),
      ['2a4f1c', 'b91e07', 'c0ffee'],
    );
  });

  test('reads status, method and url', () => {
    const [first, second] = parseSearchResults(html);
    assert.partialDeepStrictEqual(first, {
      status: 200,
      method: 'GET',
      url: 'http://127.0.0.1:8000/',
    });
    assert.partialDeepStrictEqual(second, {
      status: 500,
      method: 'POST',
      url: 'http://127.0.0.1:8000/api/orders?page=2&sort=desc',
    });
  });

  // Symfony prints the date in PHP's time zone, often UTC in containers,
  // and gives the exact time, offset included, in the datetime attribute.
  test('reads the exact time the profiler gives, whatever the time zones', () => {
    const row = `<tr><td><a href="/_profiler/aa0001">aa0001</a></td><td>200</td><td>GET</td><td>/</td>
      <td class="text-small">
        <time data-convert-to-user-timezone data-render-as-date datetime="2026-10-16T10:14:02+00:00">16-Oct-2026</time>
        <time class="newline" data-convert-to-user-timezone data-render-as-time datetime="2026-10-16T10:14:02+00:00">10:14:02</time>
      </td></tr>`;
    assert.equal(parseSearchResults(row)[0].startedAt, Date.UTC(2026, 9, 16, 10, 14, 2));
  });

  test('decodes the entities Twig escaping produces', () => {
    const row = `<tr><td><a href="/_profiler/aa0001">aa0001</a></td><td>200</td><td>GET</td><td>/o&#039;neil?a=1&amp;b=&#x3c;&quot;&unknown;&constructor;</td></tr>`;
    // Names an object inherits are not entities either.
    assert.equal(parseSearchResults(row)[0].url, `/o'neil?a=1&b=<"&unknown;&constructor;`);
  });

  test('tolerates command profiles without status or method', () => {
    const [, , command] = parseSearchResults(html);
    assert.equal(command.status, null);
    assert.equal(command.method, null);
    assert.equal(command.url, null);
    assert.equal(command.startedAt, new Date(2026, 9, 16, 10, 12, 1).getTime());
  });

  test('ignores the header row and unrelated markup', () => {
    assert.deepEqual(parseSearchResults('<table><tr><th>Status</th></tr></table>'), []);
    assert.deepEqual(parseSearchResults('<p>No result found</p>'), []);
  });
});

test('bounds parsed results even when a server ignores the requested limit', () => {
  const row = (token) => `<tr><td><a href="/_profiler/${token}">token</a></td><td>200</td><td>GET</td><td>/</td></tr>`;
  assert.equal(
    parseSearchResults(Array.from({ length: 25 }, (_, i) => row(`aa${String(i).padStart(4, '0')}`)).join('')).length,
    20,
  );
  assert.deepEqual(parseSearchResults(row('a'.repeat(65))), []);
});

test('reads the status of a row carrying indicator badges', () => {
  // Markup of Symfony 8.2 for a request that logged an error.
  const html = `<table><tbody><tr>
    <td class="text-left"><span class="status-with-indicator"><span class="label status-success">200</span>
      <span class="indicators"><a href="/_profiler/e5e80e?panel=exception"><span class="label status-error error-indicator">
      <svg viewBox="0 0 24 24" role="img"><title>Logger</title><path d="M0 0h24v24H0z"></path></svg></span></a></span></span></td>
    <td><span class="nowrap">127.0.0.1 </span></td>
    <td><span class="nowrap">GET </span></td>
    <td class="break-long-words"> http://127.0.0.1:8000/logs </td>
    <td class="text-small"><time datetime="2026-12-22T16:47:10+00:00"> 22-Dec-2026 </time>
      <time class="newline" datetime="2026-12-22T16:47:10+00:00"> 16:47:10 </time></td>
    <td class="nowrap"><a href="/_profiler/e5e80e">e5e80e</a></td>
  </tr></tbody></table>`;
  const [entry] = parseSearchResults(html);
  assert.equal(entry.token, 'e5e80e');
  assert.equal(entry.status, 200);
  assert.equal(entry.method, 'GET');
  assert.equal(entry.url, 'http://127.0.0.1:8000/logs');
});
