/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { fetchText, PROFILE_SAVE_MS, profileUrl, siteProfilerBase, wdtUrl } from '../profiler/client.js';
import { parseToolbar } from '../profiler/parsers/toolbar.js';
import { parseHtml } from '../shared/html.js';
import { profileId } from '../shared/profile-id.js';
import { isOrigin, isToken } from '../shared/validation.js';
import { createSiteWork } from './site-work.js';

/** @typedef {import('../shared/model.js').ProfileEntry} ProfileEntry */
/** @typedef {import('../shared/model.js').Site} Site */
/** @typedef {import('./history.js').CollectionGuard} CollectionGuard */

// Fetch a fragment once per profile. DOM contexts parse it without loading
// embedded resources; service workers cache it for a panel or popup to parse.
/**
 * @param {{
 *   sites: ReturnType<typeof import('./sites.js').createSites>,
 *   history: ReturnType<typeof import('./history.js').createHistory>
 * }} dependencies
 */
export function createEnricher({ sites, history }) {
  const work = createSiteWork(sites);

  /**
   * @param {string} token
   * @param {string} origin
   */
  async function enrich(token, origin) {
    if (!isToken(token) || !isOrigin(origin)) {
      return null;
    }
    await sites.load();
    const entry = await history.get(token, origin);
    if (!entry) {
      return null;
    }
    if (entry.toolbarHtml || entry.summary) {
      return entry;
    }
    const site = sites.get(origin);
    if (!site?.enabled) {
      return entry;
    }
    return collect(entry, site, 'toolbar', (html, guard) => {
      const summary = typeof document === 'undefined' ? null : parseToolbar(parseHtml(html));
      return history.patch(token, { toolbarHtml: html, summary }, origin, guard);
    });
  }

  // The popup requests one known profile's exception HTML, never an arbitrary URL.
  /**
   * @param {string} token
   * @param {string} origin
   */
  async function fetchExceptionHtml(token, origin) {
    if (!isToken(token) || !isOrigin(origin)) {
      return null;
    }
    await sites.load();
    const entry = await history.get(token, origin);
    const site = sites.get(origin);
    if (!entry || !site?.enabled) {
      return null;
    }
    return collect(entry, site, 'exception', (html) => html);
  }

  /**
   * @template T
   * @param {ProfileEntry} entry
   * @param {Site} site
   * @param {'toolbar'|'exception'} kind
   * @param {(html: string, guard: CollectionGuard) => T|Promise<T>} consume
   * @returns {Promise<T|null>}
   */
  function collect(entry, site, kind, consume) {
    const generation = history.generation(entry.origin);
    const base = siteProfilerBase(site);
    const url = kind === 'toolbar' ? wdtUrl(base, entry.token) : profileUrl(base, entry.token, 'exception');
    const key = `${profileId(entry.origin, entry.token)}|${kind}`;
    return work.run(key, site, { label: `Reading ${url}`, fallback: null }, async ({ signal, current }) => {
      const html = await fetchText(url, { signal });
      return current() && history.generation(entry.origin) === generation
        ? consume(html, { generation, signal })
        : null;
    });
  }

  function install() {
    sites.subscribe(() => work.abortStale());
    history.subscribe((entry) => {
      if (entry.source !== 'observed' || entry.type !== 'main_frame' || entry.toolbarHtml || entry.summary) {
        return;
      }
      const site = sites.get(entry.origin);
      if (site?.enabled && site.hideToolbar) {
        setTimeout(() => {
          enrich(entry.token, entry.origin).catch((error) => console.error('Profile enrichment failed', error));
        }, PROFILE_SAVE_MS);
      }
    });
  }

  return { install, enrich, fetchExceptionHtml, cancel: work.cancel };
}
