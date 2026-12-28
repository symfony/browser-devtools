/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Single entry point for the WebExtension API. Firefox exposes
// `browser`, Chrome exposes `chrome`; in MV3 both return Promises when no
// callback is given, which is the only style used in this codebase.
export const api = globalThis.browser ?? globalThis.chrome;

// Notifications are optional: Safari may not expose this namespace at all.
export function hasNotifications() {
  // Typed as always present, which Safari does not promise.
  /** @type {Partial<typeof chrome.notifications>|undefined} */
  const notifications = api.notifications;
  return Boolean(notifications?.create && notifications?.clear && notifications?.onClicked?.addListener);
}

// Only Firefox exposes runtime.getBrowserInfo().
export function isFirefox() {
  return 'getBrowserInfo' in api.runtime;
}

// Only the Safari package declares Safari settings in its manifest.
export function isSafari(extensionApi = api) {
  const manifest = /** @type {chrome.runtime.Manifest & {browser_specific_settings?: {safari?: object}}} */ (
    extensionApi.runtime.getManifest()
  );
  return Boolean(manifest.browser_specific_settings?.safari);
}
