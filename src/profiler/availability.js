/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { FETCH_TIMEOUT_MS } from '../shared/limits.js';
import { profileUrl, siteProfilerBase, trustedLink } from './client.js';

/**
 * Accepts a fetch Response, or the same fields read from webRequest details.
 * @param {{ type?: ResponseType, ok: boolean, status: number, headers: Headers }} response
 */
export function profilerWarning(response) {
  if (response.type === 'opaqueredirect') {
    return 'Profiler redirected. Check access in a new tab.';
  }
  if (!response.ok) {
    return `Profiler unavailable (HTTP ${response.status})`;
  }

  // An enforced frame-ancestors directive supersedes X-Frame-Options.
  const policies = response.headers.get('content-security-policy') ?? '';
  const ancestors = [...policies.matchAll(/(?:^|[;,])\s*frame-ancestors\s+([^;,]+)/gi)];
  if (ancestors.length) {
    for (const [, value] of ancestors) {
      if (/^'(none|self)'$/i.test(value.trim())) {
        return `Embedding blocked by CSP frame-ancestors ${value.trim()}`;
      }
    }
    return '';
  }
  const framing = response.headers.get('x-frame-options')?.toUpperCase();
  if (framing === 'DENY' || framing === 'SAMEORIGIN') {
    return `Embedding blocked by X-Frame-Options: ${framing}`;
  }
  return '';
}

// Asks the profiler of a recorded request whether the panel can embed it.
// The answer lasts when the profiler answered: framing depends on the server's
// configuration, not on the request. A missing profile or a network error
// may not happen again.
/**
 * @param {import('../shared/model.js').ProfileEntry} entry
 * @param {import('../shared/model.js').Site} site
 * @param {AbortSignal} signal
 */
export async function checkProfiler(entry, site, signal) {
  const url = profileUrl(siteProfilerBase(site), entry.token);
  if (!trustedLink(url, entry.url)) {
    return { warning: '', lasting: false };
  }
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
    });
    if (response.status === 405 || response.status === 501) {
      return { warning: '', lasting: true }; // HEAD unsupported
    }
    return { warning: profilerWarning(response), lasting: response.ok };
  } catch {
    // Offline, refused or timed out: the warning says so, and the next check asks again.
    return { warning: 'Could not reach the profiler', lasting: false };
  }
}
