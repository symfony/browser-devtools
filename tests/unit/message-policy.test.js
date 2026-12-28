import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { authorizeMessage, isPanelPort } from '../../src/background/message-policy.js';

const root = 'chrome-extension://extension-id/';
const id = 'extension-id';
const origin = 'http://app.test';
const content = { id, url: `${origin}/cart` };
const panel = { id, url: `${root}devtools/panel.html` };
const authorize = (message, sender = content) => authorizeMessage(message, sender, { root, id });

describe('message boundaries', () => {
  test('content scripts can read only their own site', () => {
    assert.equal(authorize({ type: 'site:get', origin }), false);
    assert.throws(() => authorize({ type: 'site:get', origin: 'http://other.test' }));
    for (const type of ['history:list', 'history:clear', 'sites:upsert', 'poll:now', 'panel:open']) {
      assert.throws(() => authorize({ type, origin, patch: { enabled: true } }));
    }
  });

  test('rejects foreign senders and malformed internal messages', () => {
    assert.throws(() => authorize({ type: 'sites:list' }, { ...panel, id: 'foreign' }));
    assert.throws(() => authorize({ type: 'sites:upsert', origin, patch: { origin: 'http://other.test' } }, panel));
    // A patch cannot move a profile to another site.
    assert.equal(authorize({ type: 'history:patch', token: 'aa0001', origin, fields: { panels: [] } }, panel), true);
    assert.throws(() => authorize({ type: 'history:patch', token: 'aa0001', origin, fields: { origin } }, panel));
    assert.throws(() => authorize({ type: 'history:list', limit: 100000 }, panel));
    assert.throws(() => authorize({ type: 'sites:upsert', origin, patch: { hideToolbar: 'yes' } }, panel));
    assert.throws(() => authorize({ type: 'sites:upsert', origin, patch: { toolbarMode: 'hidden' } }, panel));
    assert.throws(() => authorize({ type: 'history:list', tabId: '7' }, panel));
    assert.throws(() => authorize({ type: 'site:get', origin: 'javascript:alert(1)' }, panel));
    for (const tabId of [-1, 1.5, '7', undefined]) {
      assert.throws(() => authorize({ type: 'panel:open', tabId }, panel));
    }
    assert.equal(authorize({ type: 'panel:open', tabId: 7 }, panel), true);
  });

  test('accepts supported settings and custom collector names', () => {
    assert.equal(
      authorize({ type: 'sites:upsert', origin, patch: { hideToolbar: true, alerts: { on5xx: false } } }, panel),
      true,
    );
    assert.equal(
      authorize(
        {
          type: 'history:patch',
          origin,
          token: 'aa0001',
          fields: {
            panels: [
              {
                name: 'app.custom.collector',
                label: 'My collector',
                count: null,
                level: 'none',
                disabled: false,
                icon: null,
              },
            ],
          },
        },
        panel,
      ),
      true,
    );
  });

  test('only panel pages can subscribe to the history stream', () => {
    assert.equal(isPanelPort({ name: 'panel:7', sender: panel }, { root, id }), true);
    assert.equal(isPanelPort({ name: 'panel:7', sender: content }, { root, id }), false);
    assert.equal(isPanelPort({ name: 'other', sender: panel }, { root, id }), false);
  });

  test('accepts Safari unknown-tab panel ports without weakening sender boundaries', () => {
    assert.equal(isPanelPort({ name: 'panel:-1', sender: panel }, { root, id }), true);
    for (const sender of [
      content,
      { ...panel, id: 'foreign' },
      { ...panel, url: `${root}options/options.html` },
      { ...panel, url: `${root}devtools/panel.html?spoof=1` },
      { ...panel, url: 'https://app.test/devtools/panel.html' },
    ]) {
      assert.equal(isPanelPort({ name: 'panel:-1', sender }, { root, id }), false);
    }
    for (const name of ['panel:-2', 'panel:undefined', 'panel:null', 'panel:NaN', 'panel:1.5', undefined]) {
      assert.equal(isPanelPort({ name, sender: panel }, { root, id }), false);
    }
  });

  test('limits the missing tab ID fallback to the Safari panel', () => {
    const lookup = (sender) => authorizeMessage({ type: 'tab:origin', tabId: -1 }, sender, { root, id, safari: true });
    assert.equal(lookup(panel), true);
    for (const sender of [content, { ...panel, id: 'foreign' }, { ...panel, url: `${root}popup/popup.html` }]) {
      assert.throws(() => lookup(sender));
    }
  });

  test('accepts the Safari panel whose URL spells the extension UUID in lower case', () => {
    // Safari's runtime.getURL spells the UUID in upper case, sender URLs in lower case.
    const upper = 'safari-web-extension://3BF0D694-2F01-42B0/';
    const safariPanel = { id, url: 'safari-web-extension://3bf0d694-2f01-42b0/devtools/panel.html' };
    assert.equal(
      authorizeMessage({ type: 'history:clear', origin }, safariPanel, { root: upper, id, safari: true }),
      true,
    );
    assert.equal(
      authorizeMessage({ type: 'tab:origin', tabId: -1 }, safariPanel, { root: upper, id, safari: true }),
      true,
    );
    assert.equal(isPanelPort({ name: 'panel:-1', sender: safariPanel }, { root: upper, id }), true);
    const other = { ...safariPanel, url: 'safari-web-extension://3bf0d694-2f01-42b1/devtools/panel.html' };
    assert.throws(() => authorizeMessage({ type: 'history:clear', origin }, other, { root: upper, id, safari: true }));
    assert.equal(isPanelPort({ name: 'panel:-1', sender: other }, { root: upper, id }), false);
  });

  test('keeps the tab lookup message restricted to real nonnegative tab ids', () => {
    assert.equal(authorize({ type: 'tab:origin', tabId: 7 }, panel), true);
    for (const tabId of [-1, -2, undefined, null, '7', 1.5]) {
      assert.throws(() => authorize({ type: 'tab:origin', tabId }, panel));
    }
  });
});
