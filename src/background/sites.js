/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { profilerBaseFromLink } from '../profiler/client.js';
import { api } from '../shared/browser.js';
import { defaultSite, matchesDefaultHost } from '../shared/defaults.js';
import { MAX_DISCOVERED_SITES } from '../shared/limits.js';
import { isRecord } from '../shared/validation.js';

const STORAGE_KEY = 'sites';

/** @typedef {import('../shared/model.js').Site} Site */
/**
 * Settings a user can change, as validSitePatch() accepts them.
 * @typedef {{ enabled?: boolean, hideToolbar?: boolean, poll?: Partial<Site['poll']>, alerts?: Partial<Site['alerts']> }} SitePatch
 */
/** @typedef {(sites: Site[]) => void} SitesListener */

// Settings come back from storage as written by any version of the extension:
// fill in the defaults so readers can rely on every field, drop what is not a site.
/**
 * @param {unknown} stored  Whatever storage holds: untyped until checked here.
 * @returns {Map<string, Site>}
 */
function sitesFrom(stored) {
  /** @type {Map<string, Site>} */
  const sites = new Map();
  for (const [origin, site] of Object.entries(isRecord(stored) ? stored : {})) {
    if (isRecord(site)) {
      // Only the settings of the model are kept, whatever storage holds.
      const defaults = defaultSite(origin);
      const merged = merge(defaults, { ...site, origin });
      sites.set(
        origin,
        /** @type {Site} */ (
          Object.fromEntries(Object.keys(defaults).map((key) => [key, merged[/** @type {keyof Site} */ (key)]]))
        ),
      );
    }
  }
  return sites;
}

/**
 * @param {Site} current
 * @param {Record<string, unknown>} patch  A validated SitePatch, or settings read from storage.
 * @returns {Site}
 */
function merge(current, patch) {
  /**
   * @template {'poll'|'alerts'} K
   * @param {K} key
   * @returns {Site[K]}
   */
  const nested = (key) => ({
    ...current[key],
    ...(isRecord(patch[key]) ? patch[key] : {}),
  });
  return { ...current, ...patch, poll: nested('poll'), alerts: nested('alerts') };
}

// Site registry: in-memory map backed by storage.local, so the synchronous
// webRequest listeners can consult it without awaiting storage.
export function createSites() {
  /** @type {Set<SitesListener>} */
  const listeners = new Set();
  /** @type {Map<string, Site>} */
  let cache = new Map();
  let loaded = false;
  /** @type {Promise<Site[]>|undefined} */
  let loading;

  /** @param {Map<string, Site>} sites */
  const serialize = (sites) => JSON.stringify(Object.fromEntries(sites));
  // What this context wrote and storage.onChanged has not reported yet. A
  // write that changes nothing may never be reported: the oldest ones go.
  /** @type {string[]} */
  const unreported = [];

  function persist() {
    const written = Object.fromEntries(cache);
    const text = serialize(sitesFrom(written));
    unreported.push(text);
    unreported.splice(0, unreported.length - 16);
    return Promise.resolve(api.storage.local.set({ [STORAGE_KEY]: written })).catch((error) => {
      unreported.splice(unreported.indexOf(text), 1);
      throw error;
    });
  }
  // One failing subscriber must not keep the others out of date.
  const notify = () => {
    for (const fn of listeners) {
      try {
        fn(all());
      } catch (error) {
        console.error('A site settings subscriber failed', error);
      }
    }
  };

  function load() {
    loading ??= api.storage.local.get(STORAGE_KEY).then(
      (result) => {
        cache = sitesFrom(result[STORAGE_KEY]);
        loaded = true;
        return all();
      },
      (error) => {
        // Not cached: the next caller reads storage again.
        loading = undefined;
        throw error;
      },
    );
    return loading;
  }

  function all() {
    return [...cache.values()];
  }

  /** @param {string} origin */
  function get(origin) {
    return cache.get(origin) ?? null;
  }

  // Fail closed until persisted settings are ready. Event handlers await load().
  /** @param {string} origin */
  function isWatched(origin) {
    const site = cache.get(origin);
    if (site) {
      return site.enabled;
    }
    return loaded && matchesDefaultHost(new URL(origin).hostname);
  }

  /**
   * @param {string} origin
   * @param {string|null} [link]  A trusted X-Debug-Token-Link.
   * @returns {Site|null}
   */
  function ensure(origin, link = null) {
    let site = cache.get(origin);
    let changed = false;
    if (!site) {
      site = defaultSite(origin);
      changed = true;
    }
    if (!site.profilerBase && link) {
      // A new object, like upsert(): callers may hold the previous one.
      site = { ...site, profilerBase: profilerBaseFromLink(link) };
      changed = true;
    }
    // Any page can make a local server answer for endless *.localhost names
    // and ports: past the limit, a new site is refused, and its requests are
    // neither saved nor recorded. The sites the user adds are always saved.
    if (!cache.has(origin) && cache.size >= MAX_DISCOVERED_SITES) {
      return null;
    }
    if (changed) {
      cache.set(origin, site);
      persist()
        .catch((error) => console.error('Saving site settings failed', error))
        .finally(notify);
    }
    return site;
  }

  /**
   * @param {string} origin
   * @param {SitePatch} patch
   */
  async function upsert(origin, patch) {
    const next = merge(cache.get(origin) ?? defaultSite(origin), patch);
    cache.set(origin, next);
    await persist();
    notify();
    return next;
  }

  /** @param {string} origin */
  async function remove(origin) {
    cache.delete(origin);
    await persist();
    notify();
  }

  /** @param {SitesListener} fn */
  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // Also reports this context's own writes, in order, after any later one
  // may have changed the cache again: applying them would undo that change.
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]) {
      return;
    }
    const next = sitesFrom(changes[STORAGE_KEY].newValue);
    const text = serialize(next);
    const own = unreported.indexOf(text);
    if (own !== -1) {
      unreported.splice(0, own + 1);
      return;
    }
    if (text === serialize(cache)) {
      return;
    }
    cache = next;
    notify();
  });

  return { load, all, get, isWatched, ensure, upsert, remove, subscribe };
}
