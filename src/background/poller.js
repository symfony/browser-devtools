/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { fetchText, profileUrl, searchUrl, siteProfilerBase } from '../profiler/client.js';
import { parseSearchResults } from '../profiler/parsers/search.js';
import { api } from '../shared/browser.js';
import { sitePattern } from '../shared/defaults.js';
import { MAX_HISTORY_AGE_MS } from '../shared/limits.js';
import { profileId } from '../shared/profile-id.js';
import { createSiteWork } from './site-work.js';

const ALARM = 'poll';
const BACKGROUND_PERIOD_MINUTES = 0.5;

/** @typedef {import('../shared/model.js').Site} Site */

/**
 * @param {{
 *   sites: ReturnType<typeof import('./sites.js').createSites>,
 *   history: ReturnType<typeof import('./history.js').createHistory>
 * }} dependencies
 */
export function createPoller({ sites, history }) {
  const work = createSiteWork(sites);

  /**
   * @param {Site} site
   * @param {{ signal: AbortSignal, current: () => boolean }} task
   * @returns {Promise<number>} How many profiles were added.
   */
  async function readSite(site, { signal, current }) {
    await sites.load();
    if (!current() || !site.enabled || !site.poll.enabled) {
      return 0;
    }
    // The user can take the access back from the browser's settings, which
    // leave the site's own settings as they were.
    if (!(await api.permissions.contains({ origins: [sitePattern(site.origin)] })) || !current()) {
      return 0;
    }
    const generation = history.generation(site.origin);
    const base = siteProfilerBase(site);
    const html = await fetchText(searchUrl(base), { signal });
    let added = 0;
    // The profiler keeps profiles the history would prune at once.
    const oldest = Date.now() - MAX_HISTORY_AGE_MS;
    for (const result of parseSearchResults(html)) {
      if (!current()) {
        break;
      }
      if ((result.startedAt !== null && result.startedAt < oldest) || (await history.get(result.token, site.origin))) {
        continue;
      }
      if (!current()) {
        break;
      }
      const entry = await history.upsert(
        {
          id: profileId(site.origin, result.token),
          token: result.token,
          origin: site.origin,
          link: profileUrl(base, result.token),
          url: result.url ?? '',
          method: result.method,
          status: result.status,
          type: 'polled',
          tabId: -1,
          startedAt: result.startedAt ?? Date.now(),
          headersMs: null,
          source: 'polled',
          toolbarHtml: null,
          summary: null,
        },
        { generation, signal },
      );
      if (entry) {
        added += 1;
      }
    }
    return added;
  }

  /** @param {Site|null} site */
  function pollSite(site) {
    if (!site) {
      return Promise.resolve(0);
    }
    return work.run(site.origin, site, { label: `Polling ${site.origin}`, fallback: 0 }, (task) =>
      readSite(site, task),
    );
  }

  async function pollAll() {
    await sites.load();
    const counts = await Promise.all(sites.all().map(pollSite));
    return counts.reduce((sum, count) => sum + count, 0);
  }

  async function syncAlarm() {
    await sites.load();
    const wanted = sites.all().some((site) => site.enabled && site.poll?.enabled);
    const existing = await api.alarms.get(ALARM);
    // Creating the alarm again also updates a period changed by an update.
    if (wanted && existing?.periodInMinutes !== BACKGROUND_PERIOD_MINUTES) {
      await api.alarms.create(ALARM, { periodInMinutes: BACKGROUND_PERIOD_MINUTES });
    } else if (!wanted && existing) {
      await api.alarms.clear(ALARM);
    }
  }

  function install() {
    api.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === ALARM) {
        pollAll().catch((error) => console.error('Profile polling failed', error));
      }
    });
    const update = () => {
      work.abortStale();
      return syncAlarm().catch((error) => console.error('Poll alarm update failed', error));
    };
    sites.subscribe(update);
    update();
  }

  return { install, pollAll, pollSite, cancel: work.cancel };
}
