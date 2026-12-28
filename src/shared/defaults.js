/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Hosts watched without any configuration: loopback only, since other names
// can resolve to any machine. Keep in sync with the host_permissions and
// content_scripts.matches in src/manifest.base.json.
const DEFAULT_HOST_PATTERNS = ['localhost', '127.0.0.1', '*.localhost'];

/** @param {string} hostname */
export function matchesDefaultHost(hostname) {
  return DEFAULT_HOST_PATTERNS.some((pattern) => {
    if (pattern.startsWith('*.')) {
      return hostname.endsWith(pattern.slice(1));
    }
    return hostname === pattern;
  });
}

// Permission pattern for a site. Firefox rejects ports in match patterns,
// so the pattern covers every port of the host; code checks exact origins.
/** @param {string} origin */
export function sitePattern(origin) {
  const url = new URL(origin);
  return `${url.protocol}//${url.hostname}/*`;
}

/** @param {string} origin */
export function defaultSite(origin) {
  return {
    origin,
    enabled: true,
    profilerBase: null,
    hideToolbar: false,
    poll: {
      enabled: false,
    },
    alerts: {
      on5xx: true,
    },
  };
}

// Polling interval while a DevTools panel is open on the site.
export const POLL_INTERVAL_MS = 5000;
