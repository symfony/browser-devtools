import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_SUMMARY_BYTES } from '../../src/shared/limits.js';
import {
  isOrigin,
  isPanelName,
  isToken,
  validHistoryPatch,
  validPanels,
  validSitePatch,
} from '../../src/shared/validation.js';

const panel = (fields = {}) => ({
  name: 'request',
  label: 'Request',
  count: null,
  level: 'none',
  disabled: false,
  icon: null,
  ...fields,
});

// Nested `depth` levels deep: { a: { a: ... { a: true } } }.
const nested = (depth) => {
  let value = true;
  for (let i = 0; i < depth; i += 1) {
    value = { a: value };
  }
  return value;
};

test('accepts tokens of six to sixty-four letters and digits only', () => {
  for (const token of ['aa0001', 'A1B2C3', 'a'.repeat(64)]) {
    assert.equal(isToken(token), true, token);
  }
  for (const token of ['aa001', 'a'.repeat(65), 'aa-001', 'aa0001/', '', null, 123456]) {
    assert.equal(isToken(token), false, String(token));
  }
});

test('accepts panel names of printable characters, at most 128', () => {
  assert.equal(isPanelName('request'), true);
  assert.equal(isPanelName('é'.repeat(128)), true);
  for (const name of ['', 'a'.repeat(129), 'tab\nname', 'del\u007f', 42]) {
    assert.equal(isPanelName(name), false, JSON.stringify(name));
  }
});

test('accepts only http and https origins written as origins', () => {
  for (const origin of ['http://app.test', 'https://app.test:8443', 'http://127.0.0.1:8000']) {
    assert.equal(isOrigin(origin), true, origin);
  }
  for (const origin of ['http://app.test/', 'http://APP.test', 'ftp://app.test', 'null', 'file:///tmp', '', null]) {
    assert.equal(isOrigin(origin), false, String(origin));
  }
});

test('accepts a profiler menu of known shape, unique names and bounded size', () => {
  assert.equal(validPanels([]), true);
  assert.equal(validPanels([panel(), panel({ name: 'db', count: '3', level: 'red', icon: '<svg/>' })]), true);
  const refused = {
    'not an array': { request: panel() },
    'a duplicate name': [panel(), panel()],
    'too many panels': Array.from({ length: 129 }, (_, i) => panel({ name: `p${i}` })),
    'an unknown level': [panel({ level: 'purple' })],
    'a numeric count': [panel({ count: 3 })],
    'a long label': [panel({ label: 'x'.repeat(257) })],
    'a disabled flag that is not a boolean': [panel({ disabled: 'no' })],
    'a huge icon': [panel({ icon: 'x'.repeat(32769) })],
    'not a record': ['request'],
  };
  for (const [reason, panels] of Object.entries(refused)) {
    assert.equal(validPanels(panels), false, reason);
  }
});

test('accepts site patches of the settings a page can change, nothing else', () => {
  assert.equal(validSitePatch({ enabled: true, hideToolbar: false }), true);
  assert.equal(validSitePatch({ poll: { enabled: true }, alerts: { on5xx: false } }), true);
  const refused = [
    {},
    null,
    [],
    { enabled: 'yes' },
    { profilerBase: 'https://evil.example' },
    { poll: { on5xx: true } },
    { alerts: { enabled: true } },
    { poll: true },
    { poll: { enabled: 1 } },
  ];
  for (const patch of refused) {
    assert.equal(validSitePatch(patch), false, JSON.stringify(patch));
  }
});

test('accepts history patches of bounded, plain data', () => {
  assert.equal(validHistoryPatch({ summary: { route: 'home', timeMs: 12.5, tags: ['a', null, true] } }), true);
  assert.equal(validHistoryPatch({ panels: [panel()] }), true);
  assert.equal(validHistoryPatch({ summary: nested(8) }), true);
  const refused = {
    'no field': {},
    'an unknown field': { toolbarHtml: '<div>' },
    'a summary that is not a record': { summary: 'home' },
    'nesting past eight levels': { summary: nested(9) },
    'a number that is not finite': { exception: { line: Number.POSITIVE_INFINITY } },
    'a long string': { summary: { route: 'x'.repeat(32769) } },
    'a long array': { summary: { tags: Array(513).fill(1) } },
    'too many keys': { summary: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, i])) },
    'a __proto__ key': { summary: JSON.parse('{"__proto__": {"polluted": true}}') },
    'a constructor key': { exception: { constructor: { prototype: {} } } },
    'a function': { summary: { route: () => 'home' } },
    'invalid panels': { panels: [panel({ level: 'purple' })] },
  };
  for (const [reason, fields] of Object.entries(refused)) {
    assert.equal(validHistoryPatch(fields), false, reason);
  }
});

test('refuses payloads too large or impossible to serialize', () => {
  const big = { summary: { a: 'x'.repeat(32768), b: 'x'.repeat(32768), c: 'x'.repeat(32768) } };
  const huge = { summary: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, 'x'.repeat(32768)])) };
  assert.equal(validHistoryPatch(big), true);
  assert.ok(JSON.stringify(huge).length > MAX_SUMMARY_BYTES);
  assert.equal(validHistoryPatch(huge), false);

  const cycle = { route: 'home' };
  cycle.self = cycle;
  assert.equal(validHistoryPatch({ summary: cycle }), false);
  assert.equal(validHistoryPatch({ summary: { size: 10n } }), false);
  assert.equal(validPanels([panel({ extra: 10n })]), false);
});
