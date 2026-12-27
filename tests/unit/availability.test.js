import assert from 'node:assert/strict';
import { test } from 'node:test';
import { profilerWarning } from '../../src/profiler/availability.js';

test('reports failed profiler responses and redirects', () => {
  assert.equal(profilerWarning(new Response(null)), '');
  for (const status of [403, 404, 500]) {
    assert.ok(profilerWarning(new Response(null, { status })).includes(`HTTP ${status}`));
  }
  assert.ok(profilerWarning({ type: 'opaqueredirect' }).includes('redirected'));
});

test('only enforced frame-ancestors takes precedence over X-Frame-Options', () => {
  const warning = (headers) =>
    profilerWarning(new Response(null, { headers: { 'X-Frame-Options': 'sameorigin', ...headers } }));
  assert.ok(warning({ 'Content-Security-Policy-Report-Only': "frame-ancestors 'none'" }).includes('SAMEORIGIN'));
  assert.ok(
    warning({ 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'" }).includes(
      "frame-ancestors 'none'",
    ),
  );
  assert.ok(warning({ 'Content-Security-Policy': "frame-ancestors 'self'" }).includes("frame-ancestors 'self'"));
  assert.equal(warning({ 'Content-Security-Policy': 'frame-ancestors *' }), '');
});
