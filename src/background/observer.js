/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { profileUrl, siteProfilerBase, trustedLink } from '../profiler/client.js';
import { api, isSafari } from '../shared/browser.js';
import { profileId } from '../shared/profile-id.js';
import { isToken } from '../shared/validation.js';

const FILTER = { urls: ['<all_urls>'] };

// Chrome applies CORS before webRequest listeners see a response, unless they
// ask for extraHeaders: a response the browser then blocks, or a preflight,
// would never be recorded. The cost applies to hosts the extension may access
// only. Firefox checks CORS after its listeners and has no such option.
const EXTRA_HEADERS = api.webRequest.OnHeadersReceivedOptions?.EXTRA_HEADERS;
/** @type {Parameters<typeof chrome.webRequest.onHeadersReceived.addListener>[2]} */
const HEADERS_OPTIONS = EXTRA_HEADERS ? ['responseHeaders', EXTRA_HEADERS] : ['responseHeaders'];

// Reads X-Debug-Token on every response from a watched origin.
/**
 * Firefox also tells whether the request comes from a private window, and
 * whether the response comes from the cache.
 * @typedef {chrome.webRequest.OnHeadersReceivedDetails & { incognito?: boolean, fromCache?: boolean }} HeadersDetails
 */

/**
 * @param {{
 *   sites: ReturnType<typeof import('./sites.js').createSites>,
 *   history: ReturnType<typeof import('./history.js').createHistory>,
 *   icon?: ReturnType<typeof import('./icon.js').createIcon>
 * }} dependencies
 */
export function createObserver({ sites, history, icon }) {
  /** @type {Map<string, number>} Request id to when it started. */
  const started = new Map();

  // Firefox says whether a request is private, and Chrome never runs the
  // extension there. Safari may run it in a private window whatever the
  // manifest says, and may not say: the tab tells, asked once per tab. A tab
  // that cannot be read, or a request outside any tab, counts as private.
  const safari = isSafari();
  /** @type {Map<number, Promise<boolean>>} */
  const privateTabs = new Map();
  /** @param {HeadersDetails} details */
  function isPrivate(details) {
    if (typeof details.incognito === 'boolean' || !safari) {
      return Promise.resolve(details.incognito === true);
    }
    if (!(details.tabId >= 0)) {
      return Promise.resolve(true);
    }
    let known = privateTabs.get(details.tabId);
    if (!known) {
      known = Promise.resolve(api.tabs.get(details.tabId)).then(
        (tab) => tab.incognito !== false,
        () => {
          privateTabs.delete(details.tabId);
          return true;
        },
      );
      privateTabs.set(details.tabId, known);
    }
    return known;
  }
  // Registered by main.js synchronously, as MV3 workers require.
  function install() {
    if (safari) {
      api.tabs.onRemoved.addListener((tabId) => privateTabs.delete(tabId));
    }

    // Observation only: returning undefined leaves every request untouched.
    api.webRequest.onBeforeRequest.addListener((details) => {
      started.set(details.requestId, details.timeStamp);
      return undefined;
    }, FILTER);

    api.webRequest.onHeadersReceived.addListener(
      (details) => {
        const startedAt = started.get(details.requestId) ?? details.timeStamp;
        record(details, startedAt).catch((error) => console.error('Request recording failed', error));
        return undefined;
      },
      FILTER,
      HEADERS_OPTIONS,
    );

    /**
     * @param {HeadersDetails} details
     * @param {number} startedAt
     */
    async function record(details, startedAt) {
      // Private windows stay private: nothing of theirs is stored.
      if (await isPrivate(details)) {
        return;
      }
      await sites.load();
      const token = header(details.responseHeaders, 'x-debug-token')?.toLowerCase();
      const { origin, pathname } = new URL(details.url);
      const watched = sites.isWatched(origin);
      if (!isToken(token) || !watched) {
        if (
          details.type === 'main_frame' &&
          details.tabId >= 0 &&
          !(details.statusCode >= 300 && details.statusCode < 400)
        ) {
          const known = watched && sites.get(origin)?.enabled;
          const missing =
            known &&
            !details.fromCache &&
            !/\/_(profiler|wdt)(\/|$)/.test(pathname) &&
            /^(text\/html|application\/(xhtml\+xml|json|xml))\b/i.test(
              header(details.responseHeaders, 'content-type') ?? '',
            );
          icon?.navigate(details.tabId, origin, { missing, since: details.timeStamp });
        }
        return;
      }
      const link = trustedLink(header(details.responseHeaders, 'x-debug-token-link'), details.url);
      const site = sites.ensure(origin, link);
      if (!site) {
        return;
      }

      /** @type {import('../shared/model.js').ProfileEntry} */
      const entry = {
        id: profileId(origin, token),
        token,
        origin,
        link: link ?? (site.profilerBase ? profileUrl(siteProfilerBase(site), token) : null),
        url: details.url,
        method: details.method ?? null,
        status: details.statusCode ?? null,
        type: details.type,
        tabId: details.tabId,
        // Shared by every hop of a redirect chain, so their timing shares a common start.
        requestId: details.requestId,
        startedAt,
        headersMs: Math.round(details.timeStamp - startedAt),
        source: 'observed',
        toolbarHtml: null,
        summary: null,
      };
      const stored = history.upsert(entry);
      icon?.observe(entry, site);
      await stored;
    }

    /** @param {chrome.webRequest.OnCompletedDetails|chrome.webRequest.OnErrorOccurredDetails} details */
    const forget = (details) => started.delete(details.requestId);
    api.webRequest.onCompleted.addListener(forget, FILTER);
    api.webRequest.onErrorOccurred.addListener(forget, FILTER);
  }

  return { install };
}

/**
 * @param {chrome.webRequest.HttpHeader[]|undefined} headers
 * @param {string} name  Lower case.
 * @returns {string|null}
 */
function header(headers, name) {
  return headers?.find((h) => h.name.toLowerCase() === name)?.value ?? null;
}
