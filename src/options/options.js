/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { api, hasNotifications } from '../shared/browser.js';
import { sitePattern } from '../shared/defaults.js';
import { byId, one } from '../shared/dom.js';
import { MSG } from '../shared/messages.js';
import { send } from '../shared/messaging.js';
import { isOrigin } from '../shared/validation.js';

const container = byId('sites');
const template = /** @type {HTMLTemplateElement} */ (byId('site-template'));
const addInput = /** @type {HTMLInputElement} */ (byId('add-origin'));
const status = byId('status');
const empty = byId('no-sites');

/** @typedef {import('../shared/model.js').Site} Site */

byId('version').textContent = api.runtime.getManifest().version ?? '';

// Failures are shown on the page: a console is not where users look.
/**
 * @param {string} message
 * @param {unknown} error  Whatever the failed call rejected with, only logged.
 */
function fail(message, error) {
  console.error(message, error);
  status.textContent = `${message}. Reload this page to try again.`;
  status.hidden = false;
}
/** @param {{ includeFocused?: boolean }} [options] */
function refresh(options) {
  return render(options).catch((error) => fail('Loading the sites failed', error));
}

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.sites) {
    refresh();
  }
});

refresh();

// Existing rows are updated in place, so a change saved elsewhere (or by
// this page) does not take the focus away from the field being edited.
async function render({ includeFocused = false } = {}) {
  const sites = /** @type {Site[]} */ (await send(MSG.SITES_LIST)).sort((a, b) => a.origin.localeCompare(b.origin));
  const rows = new Map([...container.children].map((node) => [/** @type {HTMLElement} */ (node).dataset.origin, node]));
  const next = sites.map((site) => {
    const node = rows.get(site.origin) ?? createSite(site.origin);
    fill(node, site, { includeFocused });
    return node;
  });
  if (next.length !== container.children.length || next.some((node, index) => container.children[index] !== node)) {
    container.replaceChildren(...next);
  }
  empty.hidden = next.length > 0;
}

/** @param {string} origin */
function createSite(origin) {
  const node = /** @type {HTMLElement} */ (one(template.content, '.site').cloneNode(true));
  node.dataset.origin = origin;
  one(node, '.origin').textContent = origin;
  if (!hasNotifications()) {
    const alerts = /** @type {HTMLInputElement} */ (node.querySelector('[name="alerts.on5xx"]'));
    alerts.disabled = true;
    one(node, '.alerts-label').textContent = 'Notifications are unavailable in this browser';
  }
  for (const field of fieldsOf(node)) {
    field.addEventListener('change', () => save(origin, field));
  }
  one(node, '.remove').addEventListener('click', () => {
    // The list updates from storage.onChanged.
    send(MSG.SITES_REMOVE, { origin }).catch((error) => fail('Removing the site failed', error));
  });
  return node;
}

/**
 * @param {Element} node  A row made by createSite().
 * @param {Site} site
 * @param {{ includeFocused?: boolean }} [options]  Also overwrite the field that has the focus.
 */
function fill(node, site, { includeFocused = false } = {}) {
  /** @type {Element} */ (node.querySelector('.state')).textContent = site.enabled ? '' : 'Not watched';
  for (const field of fieldsOf(node)) {
    if (!includeFocused && field === document.activeElement) {
      continue;
    }
    const value = valueAt(site, field.name);
    if (field.type === 'checkbox') {
      field.checked = Boolean(value);
    } else {
      field.value = /** @type {string} */ (value ?? '');
    }
  }
}

/**
 * @param {ParentNode} node
 * @returns {NodeListOf<HTMLInputElement>}
 */
function fieldsOf(node) {
  return node.querySelectorAll('input[name]');
}

// A refused change (permission revoked, invalid value) reverts to the stored settings.
/**
 * @param {string} origin
 * @param {HTMLInputElement} field  Named after the setting's dotted path.
 */
function save(origin, field) {
  const value = field.type === 'checkbox' ? field.checked : field.value;
  send(MSG.SITES_UPSERT, { origin, patch: patchFor(field.name, value) }).catch((error) => {
    console.error('Saving the site failed', error);
    refresh({ includeFocused: true });
  });
}

addInput.addEventListener('input', () => addInput.setCustomValidity(''));

byId('add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const origin = URL.parse(addInput.value)?.origin;
  if (!isOrigin(origin)) {
    addInput.setCustomValidity('Enter a full http or https URL, scheme included.');
    addInput.reportValidity();
    return;
  }
  try {
    const granted = await api.permissions.request({ origins: [sitePattern(origin)] });
    if (!granted) {
      return;
    }
    // The list updates from storage.onChanged.
    await send(MSG.SITES_UPSERT, { origin, patch: { enabled: true } });
    addInput.value = '';
  } catch (error) {
    console.error('Adding the site failed', error);
    addInput.setCustomValidity(`This site could not be added: ${/** @type {Error} */ (error).message}`);
    addInput.reportValidity();
  }
});

/**
 * @param {object} object
 * @param {string} path  Dotted, such as "poll.enabled".
 * @returns {unknown}
 */
function valueAt(object, path) {
  // The value at each step depends on the path, so the walk is untyped.
  return path.split('.').reduce((value, key) => value?.[key], /** @type {any} */ (object));
}

// The patch that sets one setting, such as { poll: { enabled: true } }.
/**
 * @param {string} path  Dotted, such as "poll.enabled".
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function patchFor(path, value) {
  return /** @type {Record<string, unknown>} */ (
    path.split('.').reduceRight((inner, key) => ({ [key]: inner }), value)
  );
}
