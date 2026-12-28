/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { profileUrl, siteProfilerBase, trustedLink } from '../profiler/client.js';
import { api, hasNotifications } from '../shared/browser.js';
import { pathOf } from '../shared/format.js';
import { profileId } from '../shared/profile-id.js';

// Desktop notifications for observed HTTP 5xx responses, at most one per site
// every few seconds: a page could otherwise flood the desktop.
const QUIET_MS = 10_000;
const MAX_TITLE = 100;

/**
 * @param {{
 *   sites: { get(origin: string): import('../shared/model.js').Site|null },
 *   history: Pick<ReturnType<typeof import('./history.js').createHistory>, 'subscribe'|'get'>
 * }} dependencies
 */
export function createAlerts({ sites, history }) {
  const lastShown = new Map();

  function install() {
    if (!hasNotifications()) {
      return;
    }
    // One notification per failed response: later patches of the same entry
    // (summary, exception, menu) would otherwise show it again.
    history.subscribe((entry, previous) => {
      if (!isServerError(entry) || isServerError(previous)) {
        return;
      }
      const site = sites.get(entry.origin);
      if (!site?.enabled || !site.alerts.on5xx) {
        return;
      }
      const now = Date.now();
      if (now - (lastShown.get(entry.origin) ?? -Infinity) < QUIET_MS) {
        return;
      }
      lastShown.set(entry.origin, now);
      Promise.resolve(
        api.notifications.create(profileId(entry.origin, entry.token), {
          type: 'basic',
          iconUrl: api.runtime.getURL('icons/icon-128.png'),
          title: `${entry.status} ${entry.method ?? ''} ${pathOf(entry.url)}`.slice(0, MAX_TITLE),
          message: 'Click to open the profile.',
        }),
      ).catch((error) => console.error('Notification failed', error));
    });

    // Notification identity includes the origin and survives a worker restart.
    api.notifications.onClicked.addListener((id) =>
      openNotification(id).catch((error) => console.error('Opening notification failed', error)),
    );
  }

  /** @param {string} id */
  async function openNotification(id) {
    const separator = id.lastIndexOf('|');
    if (separator < 0) {
      await api.notifications.clear(id);
      return;
    }
    const entry = await history.get(id.slice(separator + 1), id.slice(0, separator));
    // Without a trusted link, the profiler is at the site's root.
    if (entry) {
      await api.tabs.create({
        url:
          trustedLink(entry.link, entry.origin) ??
          profileUrl(siteProfilerBase(sites.get(entry.origin), entry.origin), entry.token),
      });
    }
    await api.notifications.clear(id);
  }

  return { install };
}

/** @param {import('../shared/model.js').ProfileEntry|null} entry */
function isServerError(entry) {
  return entry?.source === 'observed' && (entry.status ?? 0) >= 500;
}
