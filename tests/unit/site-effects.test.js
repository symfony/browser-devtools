import assert from 'node:assert/strict';
import { test } from 'node:test';

const { createSiteEffects } = await import('../../src/background/site-effects.js');

function harness() {
  let all = [];
  let changed;
  const calls = [];
  const sites = {
    all: () => all,
    subscribe: (fn) => {
      changed = fn;
    },
  };
  const rules = {
    sync: async (sets) => calls.push(sets.map(([origin, rule]) => [origin, rule.blockWdt])),
  };
  const contentScripts = { sync: async () => calls.push('scripts') };
  const effects = createSiteEffects({ sites, rules, contentScripts });
  effects.install();
  return {
    effects,
    calls,
    set: (value) => {
      all = value;
      changed();
    },
  };
}

test('coalesces the subscription and caller and hands every site to the rules', async () => {
  const { effects, calls, set } = harness();
  set([{ origin: 'http://app.test', enabled: true, hideToolbar: true }]);
  await effects.sync();
  assert.deepEqual(calls, [[['http://app.test', true]], 'scripts']);
  set([]);
  await effects.sync();
  assert.deepEqual(calls.slice(2), [[], 'scripts']);
});

test('applies settings changes in order and skips unrelated presentation changes', async () => {
  const { effects, calls, set } = harness();
  const site = { origin: 'http://app.test', enabled: true, hideToolbar: true };
  set([site]);
  set([{ ...site, hideToolbar: false }]);
  await effects.sync();
  assert.deepEqual(calls, [[['http://app.test', true]], 'scripts', [['http://app.test', false]], 'scripts']);
  set([{ ...site, hideToolbar: false, poll: { enabled: true } }]);
  await effects.sync();
  assert.equal(calls.length, 4);
});

test('reconciles enabled changes even when toolbar mode stays in the page', async () => {
  const { effects, calls, set } = harness();
  const site = { origin: 'http://custom.example', enabled: true, hideToolbar: false };
  set([site]);
  await effects.sync();
  set([{ ...site, enabled: false }]);
  await effects.sync();
  assert.equal(calls.length, 4);
});
