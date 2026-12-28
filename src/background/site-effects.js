/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { siteProfilerBase } from '../profiler/client.js';

/**
 * Network rules of a site: its toolbar requests are redirected while it hides the toolbar.
 * @param {import('../shared/model.js').Site} site
 */
export function rulesForSite(site) {
  return {
    blockWdt: site.enabled && site.hideToolbar,
    // The toolbar lives under the profiler's mount prefix, when there is one.
    base: siteProfilerBase(site),
  };
}

// One ordered owner for effects of persisted site settings. Callers can await
// the same reconciliation that the site subscription has already scheduled.
/**
 * @param {{
 *   sites: Pick<ReturnType<typeof import('./sites.js').createSites>, 'all'|'subscribe'>,
 *   rules: Pick<typeof import('./rules-engine.js').rules, 'sync'>,
 *   contentScripts: Pick<ReturnType<typeof import('./content-scripts.js').createContentScripts>, 'sync'>
 * }} dependencies
 */
export function createSiteEffects({ sites, rules, contentScripts }) {
  let pending = Promise.resolve();
  /** @type {string|null} */
  let scheduledKey = null;

  function sync() {
    const all = sites.all();
    const key = JSON.stringify(all.map((site) => [site.origin, site.enabled, rulesForSite(site)]).sort());
    if (key === scheduledKey) {
      return pending;
    }
    scheduledKey = key;
    // The previous run already reported its failure to its caller; the queue goes on.
    pending = pending
      .catch(() => {})
      .then(async () => {
        try {
          // Every site at once: the rules engine removes those of sites gone.
          await rules.sync(all.map((site) => [site.origin, rulesForSite(site)]));
          await contentScripts.sync();
        } catch (error) {
          if (scheduledKey === key) {
            scheduledKey = null;
          }
          throw error;
        }
      });
    return pending;
  }

  function install() {
    sites.subscribe(() => sync().catch((error) => console.error('Site reconciliation failed', error)));
  }

  return { install, sync };
}
