/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { MAX_HISTORY_ENTRIES } from '../shared/limits.js';
import { MSG } from '../shared/messages.js';
import { isOrigin, isRecord, isToken, validHistoryPatch, validSitePatch } from '../shared/validation.js';

/**
 * Who the extension is: its base URL as runtime.getURL('/') gives it, its id,
 * and whether it runs in Safari, whose panels do not know their tab.
 * @typedef {{ root: string, id: string, safari?: boolean }} Extension
 */

// The path of an extension page's URL, or null for any other URL. Safari's
// runtime.getURL spells the extension's UUID in upper case, sender URLs in
// lower case: only that root is compared without case.
/**
 * @param {string|undefined} url
 * @param {string} root
 * @returns {string|null}
 */
function extensionPath(url, root) {
  return typeof url === 'string' && url.slice(0, root.length).toLowerCase() === root.toLowerCase()
    ? url.slice(root.length)
    : null;
}

/**
 * Checks a message from another context and returns whether an extension page sent it.
 * @param {Record<string, unknown>} message  Untyped: checked below to be a record with valid fields.
 * @param {chrome.runtime.MessageSender} sender
 * @param {Extension} extension
 * @returns {boolean}
 */
export function authorizeMessage(message, sender, { root: extensionRoot, id: extensionId, safari = false }) {
  if (!isRecord(message) || sender?.id !== extensionId || typeof sender.url !== 'string') {
    throw new Error('Untrusted message sender');
  }
  const internal = extensionPath(sender.url, extensionRoot) !== null;
  if (!internal && (message.type !== MSG.SITE_GET || URL.parse(sender.url)?.origin !== message.origin)) {
    throw new Error('Content scripts may only read their own site settings');
  }
  const optionalOrigin = message.origin == null || isOrigin(message.origin);
  let valid = false;
  switch (message.type) {
    case MSG.SITE_GET:
    case MSG.SITES_REMOVE:
    case MSG.POLL_SITE:
      valid = isOrigin(message.origin);
      break;
    case MSG.SITES_UPSERT:
      valid = isOrigin(message.origin) && validSitePatch(message.patch);
      break;
    case MSG.HISTORY_LIST:
      valid =
        optionalOrigin &&
        (message.tabId === undefined || Number.isInteger(message.tabId)) &&
        (message.limit === undefined ||
          // Number.isInteger() proves a number, which TypeScript cannot narrow.
          (Number.isInteger(message.limit) &&
            /** @type {number} */ (message.limit) > 0 &&
            /** @type {number} */ (message.limit) <= MAX_HISTORY_ENTRIES));
      break;
    case MSG.HISTORY_CLEAR:
      valid = optionalOrigin;
      break;
    case MSG.HISTORY_PATCH:
      valid = isOrigin(message.origin) && isToken(message.token) && validHistoryPatch(message.fields);
      break;
    case MSG.ENRICH:
    case MSG.EXCEPTION_HTML:
      valid = isOrigin(message.origin) && isToken(message.token);
      break;
    case MSG.TAB_ORIGIN:
      valid =
        (Number.isInteger(message.tabId) && /** @type {number} */ (message.tabId) >= 0) ||
        (safari && message.tabId === -1 && extensionPath(sender.url, extensionRoot) === 'devtools/panel.html');
      break;
    case MSG.PANEL_OPEN:
      valid = Number.isInteger(message.tabId) && /** @type {number} */ (message.tabId) >= 0;
      break;
    case MSG.SITES_LIST:
    case MSG.POLL_NOW:
      valid = true;
      break;
  }
  if (!valid) {
    throw new Error('Invalid message payload');
  }
  return internal;
}

/**
 * @param {chrome.runtime.Port} port
 * @param {Extension} extension
 */
export function isPanelPort(port, { root: extensionRoot, id: extensionId }) {
  return (
    port.sender?.id === extensionId &&
    // A sender without a URL parses to null, which no extension path matches.
    extensionPath(URL.parse(/** @type {string} */ (port.sender.url))?.href, extensionRoot) === 'devtools/panel.html' &&
    // Safari can expose the inspected target without a browser tab id (-1).
    // The extension identity and exact panel document remain mandatory.
    /^panel:(?:\d+|-1)$/.test(port.name)
  );
}
