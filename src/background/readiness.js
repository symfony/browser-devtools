/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// What messages wait for: the settings, loaded once. Their effects (network
// rules, content scripts) are applied alongside, never in the way: a browser
// refusing one rule must not leave the popup and panels without history.
// A failure is not kept: the next message tries again.
/**
 * @param {{
 *   sites: { load: () => Promise<unknown> },
 *   siteEffects: { sync: () => Promise<void> },
 * }} dependencies
 * @returns {() => Promise<void>}
 */
export function createReadiness({ sites, siteEffects }) {
  /** @type {Promise<unknown>|undefined} */
  let loading;
  /** @type {Promise<void>|undefined} */
  let applying;

  return async function ready() {
    loading ??= sites.load().catch((error) => {
      loading = undefined;
      throw error;
    });
    await loading;
    // One reconciliation at a time; siteEffects also runs one per change.
    if (!applying) {
      applying = siteEffects.sync().catch((error) => {
        applying = undefined;
        console.error('Applying the site settings failed', error);
      });
    }
  };
}
