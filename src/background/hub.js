/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { isSafari } from '../shared/browser.js';
import { defaultSite, matchesDefaultHost, sitePattern } from '../shared/defaults.js';
import { EVENT, MSG, PANEL } from '../shared/messages.js';
import { isOrigin } from '../shared/validation.js';
import { authorizeMessage, isPanelPort } from './message-policy.js';

/** @typedef {import('../shared/model.js').ProfileEntry} ProfileEntry */
/** @typedef {import('../shared/model.js').Site} Site */
/**
 * An event streamed to panels. Only EVENT.ENTRY events carry an entry.
 * @typedef {{ type: string, entry?: ProfileEntry, entries?: ProfileEntry[], origin?: string|null, ids?: string[], sites?: Site[] }} PanelEvent
 */
/**
 * @typedef {object} PanelConnection
 * @property {number} tabId  -1 when Safari does not tell the panel's tab.
 * @property {string|null} origin  The site the panel's tab shows.
 * @property {(message: PanelEvent) => void} postMessage
 */

// Panels and lists leave out raw toolbar fragments, tens of kilobytes each:
// summarizing a profile reads its fragment back with ENRICH.
/** @param {ProfileEntry} entry */
function streamed(entry) {
  return entry.toolbarHtml ? { ...entry, toolbarHtml: null } : entry;
}

// Message router. One-shot messages answer with sendResponse; ports from
// DevTools panels receive the history stream; messages wake an idle worker.
/**
 * @param {{
 *   api: typeof chrome,
 *   sites: ReturnType<typeof import('./sites.js').createSites>,
 *   history: ReturnType<typeof import('./history.js').createHistory>,
 *   enricher: ReturnType<typeof import('./enricher.js').createEnricher>,
 *   poller: ReturnType<typeof import('./poller.js').createPoller>,
 *   siteEffects: ReturnType<typeof import('./site-effects.js').createSiteEffects>,
 *   ready: () => Promise<void>
 * }} dependencies
 */
export function createHub({ api, sites, history, enricher, poller, siteEffects, ready }) {
  /** @type {Set<PanelConnection>} */
  const ports = new Set();
  const extension = { root: api.runtime.getURL('/'), id: api.runtime.id, safari: isSafari(api) };

  // Each handler receives a message authorizeMessage() has checked: its fields are as typed.
  const handlers = {
    // Default settings are answered, not stored: a site is created by its first profiled response.
    /** @param {{ origin: string }} message */
    [MSG.SITE_GET]: ({ origin }) => sites.get(origin) ?? (sites.isWatched(origin) ? defaultSite(origin) : null),
    [MSG.SITES_LIST]: () => sites.all(),
    /** @param {{ origin: string, patch: import('./sites.js').SitePatch }} message */
    [MSG.SITES_UPSERT]: async ({ origin, patch }) => {
      if (!(await api.permissions.contains({ origins: [sitePattern(origin)] }))) {
        throw new Error('Site access has not been granted');
      }
      enricher.cancel(origin);
      poller.cancel(origin);
      const site = await sites.upsert(origin, patch);
      await siteEffects.sync();
      return site;
    },
    // Forgetting a site also drops its history and, unless another site of
    // the same host still uses it, the host access the user granted.
    /** @param {{ origin: string }} message */
    [MSG.SITES_REMOVE]: async ({ origin }) => {
      enricher.cancel(origin);
      poller.cancel(origin);
      await sites.remove(origin);
      await history.clear(origin);
      const pattern = sitePattern(origin);
      const shared = sites.all().some((site) => sitePattern(site.origin) === pattern);
      if (!shared && !matchesDefaultHost(new URL(origin).hostname)) {
        await api.permissions.remove({ origins: [pattern] });
      }
      await siteEffects.sync();
      return true;
    },
    /** @param {{ origin?: string|null, tabId?: number|null, limit?: number }} message */
    [MSG.HISTORY_LIST]: async ({ origin = null, tabId = null, limit }) =>
      (await history.list({ origin, tabId, limit })).map(streamed),
    /** @param {{ token: string, origin: string, fields: Partial<Pick<ProfileEntry, 'summary'|'panels'|'exception'>> }} message */
    [MSG.HISTORY_PATCH]: ({ token, origin, fields }) => history.patch(token, fields, origin),
    /** @param {{ origin?: string|null }} message */
    [MSG.HISTORY_CLEAR]: ({ origin = null }) => {
      enricher.cancel(origin);
      poller.cancel(origin);
      return history.clear(origin);
    },
    /** @param {{ token: string, origin: string }} message */
    [MSG.ENRICH]: ({ token, origin }) => enricher.enrich(token, origin),
    /** @param {{ token: string, origin: string }} message */
    [MSG.EXCEPTION_HTML]: ({ token, origin }) => enricher.fetchExceptionHtml(token, origin),
    [MSG.POLL_NOW]: () => poller.pollAll(),
    /** @param {{ origin: string }} message */
    [MSG.POLL_SITE]: ({ origin }) => poller.pollSite(sites.get(origin)),
    // Safari reports -1 for the inspected tab and omits inspectedWindow.eval.
    /** @param {{ tabId: number }} message */
    [MSG.TAB_ORIGIN]: async ({ tabId }) => {
      try {
        if (tabId === -1) {
          const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
          return URL.parse(tab?.url ?? '')?.origin ?? null;
        }
        const tab = await api.tabs.get(tabId);
        return URL.parse(tab.url ?? '')?.origin ?? null;
      } catch {
        // The tab closed meanwhile: it shows no site.
        return null;
      }
    },
    // Safari panels do not know their tab (-1): one counts as open on any tab.
    /** @param {{ tabId: number }} message */
    [MSG.PANEL_OPEN]: ({ tabId }) => [...ports].some((port) => port.tabId === tabId || port.tabId === -1),
  };

  function install() {
    api.runtime.onMessage.addListener((message, sender, sendResponse) => {
      const handler = handlers[message?.type];
      if (!handler) {
        return false;
      }
      Promise.resolve()
        .then(async () => {
          const internal = authorizeMessage(message, sender, extension);
          await ready();
          const result = await handler(message);
          // Content scripts may only read their site's settings, answered while it is enabled.
          return !internal && !(/** @type {Partial<Site>|null} */ (result)?.enabled) ? null : result;
        })
        .then((result) => sendResponse({ ok: true, result }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    });

    api.runtime.onConnect.addListener((port) => {
      if (!isPanelPort(port, extension)) {
        port.disconnect();
        return;
      }
      let connected = true;
      let buffering = true;
      let snapshot = 0;
      /** @type {PanelEvent[]} */
      const queued = [];
      // A panel lists the requests of the site its tab shows, and says which
      // one it is: it receives that site's history and requests, no other.
      /** @param {PanelEvent} message */
      const wanted = (message) =>
        // EVENT.ENTRY events always carry their entry.
        message.type !== EVENT.ENTRY || /** @type {ProfileEntry} */ (message.entry).origin === connection.origin;
      /** @type {PanelConnection} */
      const connection = {
        tabId: Number(port.name.slice('panel:'.length)),
        /** @type {string|null} */
        origin: null,
        postMessage(message) {
          if (!wanted(message)) {
            return;
          }
          if (buffering) {
            queued.push(message);
          } else {
            port.postMessage(message);
          }
        },
      };
      ports.add(connection);
      port.onDisconnect.addListener(() => {
        connected = false;
        ports.delete(connection);
      });
      port.onMessage.addListener((message) => {
        if (message?.type !== PANEL.WATCH) {
          return;
        }
        const origin = isOrigin(message.origin) ? message.origin : null;
        const current = ++snapshot;
        connection.origin = origin;
        // Buffer mutations while the IndexedDB snapshot is being read.
        buffering = true;
        ready()
          .then(async () => {
            const entries = origin ? await history.list({ origin }) : [];
            if (!connected || current !== snapshot) {
              return;
            }
            port.postMessage({ type: EVENT.HISTORY, origin, entries: entries.map(streamed) });
            port.postMessage({ type: EVENT.SITES, sites: sites.all() });
            buffering = false;
            for (const queuedMessage of queued.splice(0)) {
              if (wanted(queuedMessage)) {
                port.postMessage(queuedMessage);
              }
            }
          })
          .catch((error) => {
            // A snapshot the panel no longer waits for fails without consequence.
            if (current !== snapshot) {
              return;
            }
            console.error('Streaming the history to a panel failed', error);
            ports.delete(connection);
            port.disconnect();
          });
      });
    });

    history.subscribe((entry) => broadcast({ type: EVENT.ENTRY, entry: streamed(entry) }));
    history.subscribeRemovals((change) => broadcast({ ...change, type: EVENT.REMOVED }));
    sites.subscribe((all) => broadcast({ type: EVENT.SITES, sites: all }));
  }

  /** @param {PanelEvent} message */
  function broadcast(message) {
    for (const port of ports) {
      try {
        port.postMessage(message);
      } catch {
        ports.delete(port);
      }
    }
  }

  return { install };
}
