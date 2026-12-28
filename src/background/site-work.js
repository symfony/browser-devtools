/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Work on a site's profiler, shared by the enricher and the poller: one run
// per key at a time, stopped when the site's settings change or its history
// is cleared.
/**
 * @typedef {object} Work
 * @property {string} origin
 * @property {string} settings  The site's settings when the work started, as JSON.
 * @property {AbortController} controller
 * @property {Promise<unknown>|null} promise
 */

/** @param {{ get(origin: string): import('../shared/model.js').Site|null }} sites */
export function createSiteWork(sites) {
  /** @type {Map<string, Work>} */
  const inFlight = new Map();

  /**
   * @template T
   * @param {string} key
   * @param {{origin: string}} site
   * @param {{label: string, fallback: T}} options
   * @param {(work: {signal: AbortSignal, current: () => boolean}) => Promise<T>} task
   * @returns {Promise<T>}
   */
  function run(key, site, { label, fallback }, task) {
    // Cancelled work stays listed until it settles: it is not joined.
    const running = inFlight.get(key);
    if (running && !running.controller.signal.aborted) {
      // Work joined under the same key resolves to the same type.
      return /** @type {Promise<T>} */ (running.promise);
    }
    const controller = new AbortController();
    const settings = JSON.stringify(site);
    /** @type {{origin: string, settings: string, controller: AbortController, promise: Promise<T>|null}} */
    const work = { origin: site.origin, settings, controller, promise: null };
    // Still worth finishing: not cancelled, and the site's settings unchanged.
    const current = () => !controller.signal.aborted && JSON.stringify(sites.get(site.origin)) === settings;
    // Started at once, like a fetch: a failure to start is reported the same way.
    work.promise = (async () => task({ signal: controller.signal, current }))()
      .catch((error) => {
        // Cancelled work (settings changed, history cleared) is expected; anything else is reported.
        if (!controller.signal.aborted) {
          console.warn(`${label} failed`, error);
        }
        return fallback;
      })
      .finally(() => {
        if (inFlight.get(key) === work) {
          inFlight.delete(key);
        }
      });
    inFlight.set(key, work);
    return /** @type {Promise<T>} */ (work.promise);
  }

  /** @param {string|null} [origin]  Every site's work when null. */
  function cancel(origin = null) {
    for (const work of inFlight.values()) {
      if (!origin || work.origin === origin) {
        work.controller.abort();
      }
    }
  }

  function abortStale() {
    for (const work of inFlight.values()) {
      if (JSON.stringify(sites.get(work.origin)) !== work.settings) {
        work.controller.abort();
      }
    }
  }

  return { run, cancel, abortStale };
}
