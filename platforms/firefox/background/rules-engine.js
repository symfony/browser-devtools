/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { api } from '../shared/browser.js';

// Firefox network-rule engine, overriding src/background/rules-engine.js.
//
// Blocking webRequest. install() must run synchronously
// during module evaluation of the background script.
//
// Relocated toolbars get their _wdt requests redirected to empty extension
// resources rather than cancelled: a cancelled request shows up as an error
// in the page console, an empty 200 keeps the toolbar script quiet.
// Kept in memory: after the background page wakes, the set is empty until the
// site settings load, so the toolbar request that woke it can go through.
/** @type {Set<string>} Origins whose toolbar requests are redirected. */
const relocated = new Set();

function install() {
  api.webRequest.onBeforeRequest.addListener(
    (/** @type {chrome.webRequest.OnBeforeRequestDetails & { originUrl?: string }} */ details) => {
      if (relocated.size === 0) {
        return undefined;
      }
      // Only the site's own pages: other websites must not see the redirect,
      // which would tell them the extension is installed.
      const url = new URL(details.url);
      const initiator = URL.parse(details.originUrl ?? '')?.origin;
      if (!relocated.has(url.origin) || initiator !== url.origin || !url.pathname.includes('/_wdt/')) {
        return undefined;
      }
      const resource = url.pathname.endsWith('/_wdt/styles') ? 'blank.css' : 'blank.html';
      return { redirectUrl: api.runtime.getURL(resource) };
    },
    // Only toolbar requests block on this listener, wherever the profiler is mounted.
    { urls: ['*://*/*_wdt/*'] },
    ['blocking'],
  );
}

/** @param {Array<[string, { blockWdt: boolean }]>} sites */
async function sync(sites) {
  relocated.clear();
  for (const [origin, { blockWdt }] of sites) {
    if (blockWdt) {
      relocated.add(origin);
    }
  }
}

export const rules = { install, sync };
