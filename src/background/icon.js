/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { checkProfiler } from '../profiler/availability.js';
import { PROFILE_SAVE_MS, siteProfilerBase } from '../profiler/client.js';
import { api, isSafari } from '../shared/browser.js';
import { pathOf, summaryLine } from '../shared/format.js';
import { levelOf } from '../shared/level.js';
import { drawMark, drawToolbarMark } from '../shared/mark.js';

// Two states: opaque when the page has a Symfony profile, faded otherwise. The
// latest request stays in the hover title. The badge counts the requests
// Symfony profiled since the page loaded, the page included, once the page
// made one: red while the latest one is red, as in the panel, grey otherwise.
// An orange "!" replaces it when the page's profiler cannot be reached. OffscreenCanvas works in Chrome's background service worker.

const INACTIVE_OPACITY = 0.4;
const WARNING = '#c2410c';
const COUNT = '#525866';
const FAILED = '#c5221f';
/** @param {number} tabId */
function pageKey(tabId) {
  return `page:${tabId}`;
}
const SIZES = [16, 32];
const EMBEDDING_CHECK_MS = 60_000;

/** @typedef {import('../shared/model.js').ProfileEntry} ProfileEntry */
/** @typedef {import('../shared/model.js').Site} Site */
/**
 * What the toolbar button shows for a tab's page.
 * @typedef {object} TabState
 * @property {string} origin
 * @property {boolean} missing  The page came without a debug token.
 * @property {AbortController} controller  Stops the profiler check of the page.
 * @property {string} warning
 * @property {ProfileEntry|null} latest
 * @property {ReturnType<typeof setTimeout>|undefined} timer
 * @property {Map<string, boolean>} requests  Profile id to whether it is the page.
 */

/**
 * @param {{
 *   history: ReturnType<typeof import('./history.js').createHistory>,
 *   sites: ReturnType<typeof import('./sites.js').createSites>|null
 * }} dependencies
 */
export function createIcon({ history, sites }) {
  /** @type {Map<number, TabState>} */
  const tabs = new Map();
  // Each check makes the server render a whole profiler page: the answer of a
  // profiler that answered is kept for a minute.
  /** @type {Map<string|null, {warning: string, at: number}>} Profiler base to its answer. */
  const embedding = new Map();

  /** @param {number} tabId */
  function forget(tabId) {
    const state = tabs.get(tabId);
    if (!state) {
      return;
    }
    clearTimeout(state.timer);
    state.controller.abort();
    tabs.delete(tabId);
    if (tabs.size === 0) {
      api.tabs.onUpdated.removeListener(restore);
    }
  }

  // A navigation can reset the browser action after onHeadersReceived.
  // Restore the latest state only for the document's own watched origin.
  // Listened to only while a tab shows a state: Chrome cannot filter this
  // event, so a listener added at startup would wake the worker on every
  // navigation in every tab, and a woken worker has no state to restore.
  /**
   * @param {number} tabId
   * @param {chrome.tabs.OnUpdatedInfo} change
   * @param {chrome.tabs.Tab} tab
   */
  function restore(tabId, change, tab) {
    if (change.status !== 'complete') {
      return;
    }
    const state = tabs.get(tabId);
    if (!state) {
      return;
    }
    if (URL.parse(tab.url ?? '')?.origin !== state.origin) {
      forget(tabId);
      paint(tabId, {});
      return;
    }
    paint(tabId, state);
  }

  // `since` is when the page loaded. The worker can stop between two requests
  // of a page, so it is kept in session storage to count them again on wake.
  /**
   * @param {number} tabId
   * @param {string} origin
   * @param {{ missing?: boolean, latest?: ProfileEntry|null, since?: number|null }} [page]
   *   Whether the page came without a token, its own profile, and when it loaded.
   * @returns {TabState}
   */
  function navigate(tabId, origin, { missing = false, latest = null, since = null } = {}) {
    forget(tabId);
    const state = {
      origin,
      missing,
      controller: new AbortController(),
      warning: '',
      latest,
      timer: undefined,
      /** @type {Map<string, boolean>} Profile id to whether it is the page. */
      requests: new Map(),
    };
    if (latest) {
      state.requests.set(latest.id, latest.type === 'main_frame');
    }
    tabs.set(tabId, state);
    if (!api.tabs.onUpdated.hasListener(restore)) {
      api.tabs.onUpdated.addListener(restore);
    }
    if (since !== null) {
      // Lost, a worker woken during the page counts its requests from zero.
      Promise.resolve(api.storage.session.set({ [pageKey(tabId)]: since })).catch((error) =>
        console.warn('Saving the page start failed', error),
      );
    }
    paint(tabId, state);
    return state;
  }

  /**
   * Requests of the tab's page recorded before the worker stopped.
   * @param {number} tabId
   * @param {string} origin
   * @returns {Promise<Map<string, boolean>>}
   */
  async function pageRequests(tabId, origin) {
    const key = pageKey(tabId);
    const since = (await api.storage.session.get(key))[key];
    /** @type {Map<string, boolean>} */
    const requests = new Map();
    if (typeof since !== 'number') {
      return requests;
    }
    for (const entry of await history.list({ origin, tabId, since })) {
      if (entry.source === 'observed') {
        requests.set(entry.id, entry.type === 'main_frame');
      }
    }
    return requests;
  }

  // A woken worker has no state for the tab of a sub-request: the tab may show
  // another site by now, or a page of another origin calling this one.
  /** @param {ProfileEntry} entry */
  async function shows(entry) {
    const tab = await Promise.resolve(api.tabs.get(entry.tabId)).catch(() => null);
    return URL.parse(tab?.url ?? '')?.origin === entry.origin;
  }

  /** @param {ProfileEntry} entry */
  async function wake(entry) {
    const { tabId, origin } = entry;
    const shown = await shows(entry);
    const requests = shown && !tabs.has(tabId) ? await pageRequests(tabId, origin) : null;
    let state = tabs.get(tabId);
    if (!state) {
      if (!requests) {
        return;
      }
      state = navigate(tabId, origin);
      for (const [id, request] of requests) {
        state.requests.set(id, request);
      }
    } else if (state.origin !== origin) {
      return;
    }
    state.latest = entry;
    state.missing = false;
    state.requests.set(entry.id, false);
    paint(tabId, state);
  }

  /**
   * @param {ProfileEntry} entry
   * @param {Site} site
   */
  function observe(entry, site) {
    const { tabId, origin, type } = entry;
    if (tabId < 0) {
      return;
    }
    const main = type === 'main_frame';
    let state = tabs.get(tabId);
    if (!main && state && state.origin !== origin) {
      return;
    }
    if (main) {
      state = navigate(tabId, origin, { latest: entry, since: entry.startedAt });
    } else {
      if (!state) {
        wake(entry).catch((error) => console.warn('Counting the page requests failed', error));
        return;
      }
      state.latest = entry;
      state.missing = false;
      state.requests.set(entry.id, false);
      paint(tabId, state);
    }
    const status = entry.status ?? 0;
    if (!main || (status >= 300 && status < 400)) {
      return;
    }

    // A later navigation cancels both the timer and any outstanding request.
    state.timer = setTimeout(async () => {
      const base = siteProfilerBase(site);
      const known = embedding.get(base);
      let warning = known && Date.now() - known.at < EMBEDDING_CHECK_MS ? known.warning : undefined;
      if (warning === undefined) {
        const check = await checkProfiler(entry, site, state.controller.signal);
        if (check.lasting) {
          embedding.set(base, { warning: check.warning, at: Date.now() });
        }
        warning = check.warning;
      }
      if (!warning || tabs.get(tabId) !== state) {
        return;
      }
      state.warning = warning;
      paint(tabId, state);
    }, PROFILE_SAVE_MS);
  }

  function install() {
    // Tabs the extension has not painted show the browser-wide icon: faded,
    // like any page without a profile.
    Promise.resolve(api.action.setIcon({ imageData: imageData(false) })).catch((error) =>
      console.warn('Setting the toolbar icon failed', error),
    );
    history.subscribe(async (entry) => {
      if (entry.tabId < 0 || entry.source !== 'observed') {
        return;
      }
      const state = tabs.get(entry.tabId);
      if (state) {
        if (!state.latest || state.latest.id !== entry.id || state.latest.requestId !== entry.requestId) {
          return;
        }
        if (!entry.summary || entry.summary === state.latest.summary) {
          return;
        }
        state.latest = { ...state.latest, summary: entry.summary };
        paint(entry.tabId, state);
        return;
      }
      // A worker can wake up for an enrichment after its tab state expired.
      const recent = (await history.list({ origin: entry.origin, tabId: entry.tabId })).find(
        (item) => item.source === 'observed',
      );
      const requests = await pageRequests(entry.tabId, entry.origin).catch(() => new Map());
      if (!tabs.has(entry.tabId) && sites?.isWatched(entry.origin) !== false && (await shows(entry))) {
        paint(entry.tabId, { latest: recent ?? entry, requests });
      }
    });
    api.tabs.onRemoved.addListener((tabId) => {
      forget(tabId);
      Promise.resolve(api.storage.session.remove(pageKey(tabId))).catch((error) =>
        console.warn('Forgetting the page start failed', error),
      );
    });
    sites?.subscribe(() => {
      for (const [tabId, state] of tabs) {
        if (!sites.get(state.origin)?.enabled) {
          forget(tabId);
          paint(tabId, {});
        }
      }
    });
  }

  /**
   * @param {number} tabId
   * @param {{latest?: import('../shared/model.js').ProfileEntry|null, warning?: string, missing?: boolean, requests?: Map<string, boolean>}} state
   */
  function paint(tabId, { latest = null, warning = '', missing = false, requests = new Map() }) {
    // The page alone is not worth a badge: count it from its first request on.
    const count = [...requests.values()].includes(false) ? requests.size : 0;
    const title = latest
      ? [
          warning || 'Symfony Profiler detected',
          titleOf(latest),
          ...(count ? [`${count} profiled ${count === 1 ? 'request' : 'requests'} on this page`] : []),
        ].join('\n')
      : missing
        ? 'No debug token on this page. Profiling may be disabled.'
        : 'Symfony Profiler';
    const text = warning ? '!' : count > 99 ? '99+' : count ? String(count) : '';
    const color = warning ? WARNING : latest && levelOf(latest) === 'red' ? FAILED : COUNT;
    // The tab may close before these resolve; the next paint sets them again.
    const ignore = () => {};
    Promise.resolve(api.action.setIcon({ tabId, imageData: imageData(Boolean(latest)) })).catch(ignore);
    Promise.resolve(api.action.setBadgeText({ tabId, text })).catch(ignore);
    if (text) {
      Promise.resolve(api.action.setBadgeBackgroundColor({ tabId, color })).catch(ignore);
      Promise.resolve(api.action.setBadgeTextColor?.({ tabId, color: '#ffffff' })).catch(ignore);
    }
    Promise.resolve(api.action.setTitle({ tabId, title })).catch(ignore);
  }

  return { install, observe, navigate };
}

// Two images only, drawn once each: every observed request repaints the icon.
/** @type {Map<boolean, Record<number, ImageData>>} Whether active to the image of each size. */
const images = new Map();

/** @param {boolean} active */
function imageData(active) {
  if (!images.has(active)) {
    images.set(active, Object.fromEntries(SIZES.map((size) => [size, draw(size, active)])));
  }
  // Set just above when missing.
  return /** @type {Record<number, ImageData>} */ (images.get(active));
}

/**
 * @param {number} size
 * @param {boolean} active
 */
function draw(size, active) {
  // Safari tints template images itself, so the lettering must stand out in
  // alpha alone.
  const mark = isSafari() ? drawToolbarMark : drawMark;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = context2d(canvas);
  if (active) {
    mark(ctx, size);
    return ctx.getImageData(0, 0, size, size);
  }
  // Fade the finished mark as a whole: fading each of its layers would let the
  // white underlay show as a lighter disk inside the black one.
  const full = new OffscreenCanvas(size, size);
  mark(context2d(full), size);
  ctx.globalAlpha = INACTIVE_OPACITY;
  ctx.drawImage(full, 0, 0);
  return ctx.getImageData(0, 0, size, size);
}

/** @param {import('../shared/model.js').ProfileEntry} entry */
function titleOf(entry) {
  const lines = [`${entry.status ?? ''} ${entry.method ?? ''} ${pathOf(entry.url)}`.trim()];
  if (entry.summary) {
    const figures = summaryLine(entry.summary);
    if (figures) {
      lines.push(figures);
    }
  } else if (entry.headersMs != null) {
    lines.push(`${entry.headersMs}ms`);
  }
  lines.push(`token ${entry.token}`);
  return lines.join('\n');
}

/** @param {OffscreenCanvas} canvas */
function context2d(canvas) {
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('No 2D canvas in this worker');
  }
  return context;
}
