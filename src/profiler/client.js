/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import {
  FETCH_TIMEOUT_MS,
  MAX_CONCURRENT_FETCHES,
  MAX_QUEUED_FETCHES,
  MAX_RESPONSE_BYTES,
  MAX_SEARCH_RESULTS,
} from '../shared/limits.js';

// Only a profiler on the response's exact origin may receive credentialed requests.
/**
 * @param {string|null|undefined} link
 * @param {string} requestUrl
 */
export function trustedLink(link, requestUrl) {
  const url = URL.parse(link ?? '');
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.origin !== URL.parse(requestUrl)?.origin ||
    url.username ||
    url.password ||
    !/\/_profiler\/[a-z0-9]{6,64}$/i.test(url.pathname)
  ) {
    return null;
  }
  return url.href;
}

// Symfony saves a profile on kernel.terminate, after sending the response:
// reading it as soon as the headers arrive can find none yet.
export const PROFILE_SAVE_MS = 500;

// Symfony renders "open in editor" links from SYMFONY_IDE (or
// xdebug.file_link_format), path mappings included. Only editor schemes are
// handed to a tab: a profiler could otherwise launch any protocol handler.
const EDITORS = new Set([
  'atom:',
  'cursor:',
  'emacs:',
  'idea:',
  'jetbrains:',
  'mvim:',
  'nova:',
  'phpstorm:',
  'subl:',
  'txmt:',
  'vscode:',
  'vscode-insiders:',
  'vscodium:',
  'windsurf:',
  'zed:',
]);

/** @param {string|null|undefined} href */
export function editorLink(href) {
  if (typeof href !== 'string' || href.length > 4096) {
    return null;
  }
  const url = URL.parse(href);
  return url && EDITORS.has(url.protocol) ? url.href : null;
}

/** @param {string|null|undefined} link */
export function profilerBaseFromLink(link) {
  const url = URL.parse(link ?? '');
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return null;
  }
  const match = url.pathname.match(/^(.*)\/_profiler\/[a-z0-9]{6,64}$/i);
  return match ? `${url.origin}${match[1]}` : null;
}

// Revalidate persisted bases too: settings may predate the exact-origin rule.
// Without settings, the profiler is assumed at the root of the given origin.
/** @typedef {{origin: string, profilerBase?: string|null}} ProfilerSite */
/**
 * @overload
 * @param {ProfilerSite} site
 * @param {string|null} [origin]
 * @returns {string}
 */
/**
 * @overload
 * @param {ProfilerSite|null|undefined} site
 * @param {string} origin
 * @returns {string}
 */
/**
 * @param {ProfilerSite|null|undefined} site
 * @param {string|null} [origin]
 * @returns {string|null}
 */
export function siteProfilerBase(site, origin = null) {
  if (!site) {
    return origin;
  }
  const url = URL.parse(site.profilerBase ?? '');
  return url && url.origin === site.origin && !url.username && !url.password && !url.search && !url.hash
    ? `${url.origin}${url.pathname.replace(/\/$/, '')}`
    : site.origin;
}

/**
 * @param {string} base
 * @param {string} token
 * @param {string|null} [panel]
 */
export function profileUrl(base, token, panel = null) {
  const url = `${base}/_profiler/${token}`;
  return panel ? `${url}?panel=${encodeURIComponent(panel)}` : url;
}

/**
 * @param {string} base
 * @param {string} token
 */
export function wdtUrl(base, token) {
  return `${base}/_wdt/${token}`;
}

/** @param {string} base */
export function latestUrl(base) {
  return `${base}/_profiler/latest`;
}

/**
 * @param {string} base
 * @param {number} [limit]
 */
export function searchUrl(base, limit = MAX_SEARCH_RESULTS) {
  return `${base}/_profiler/empty/search/results?limit=${limit}`;
}

let active = 0;
/** @type {Array<() => void>} */
const waiting = [];

/**
 * Waits for a fetch slot; the promise resolves to the function that frees it.
 * @param {AbortSignal} signal
 * @returns {Promise<() => void>}
 */
function acquire(signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const start = () => {
      signal.removeEventListener('abort', abort);
      active += 1;
      resolve(() => {
        active -= 1;
        waiting.shift()?.();
      });
    };
    const abort = () => {
      const index = waiting.indexOf(start);
      if (index !== -1) {
        waiting.splice(index, 1);
      }
      reject(signal.reason);
    };
    if (active < MAX_CONCURRENT_FETCHES) {
      start();
    } else if (waiting.length >= MAX_QUEUED_FETCHES) {
      reject(new Error('Profiler request queue is full'));
    } else {
      waiting.push(start);
      signal.addEventListener('abort', abort, { once: true });
    }
  });
}

/**
 * Read HTML within a shared concurrency, time and decoded-body byte budget.
 * @param {string} url
 * @param {{signal?: AbortSignal, timeoutMs?: number}} options
 * @returns {Promise<string>}
 */
export async function fetchText(url, { signal, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const release = await acquire(combined);
  /** @type {ReadableStreamDefaultReader<Uint8Array>|undefined} */
  let reader;
  const abort = () => reader?.cancel(combined.reason).catch(() => {});
  try {
    combined.throwIfAborted();
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: combined,
    });
    if (combined.aborted) {
      await response.body?.cancel();
      combined.throwIfAborted();
    }
    // redirect: 'error' already refuses any redirect, to another origin or not.
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Profiler request refused (${response.status})`);
    }
    const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (!['text/html', 'application/xhtml+xml'].includes(contentType ?? '')) {
      await response.body?.cancel();
      throw new Error('Profiler response is not HTML');
    }
    if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
      await response.body?.cancel();
      throw new Error('Profiler response exceeds the byte budget');
    }
    if (!response.body) {
      return '';
    }
    reader = response.body.getReader();
    combined.addEventListener('abort', abort, { once: true });
    let bytes = 0;
    let html = '';
    const decoder = new TextDecoder();
    for (;;) {
      combined.throwIfAborted();
      const { value, done } = await reader.read();
      combined.throwIfAborted();
      if (done) {
        return html + decoder.decode();
      }
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error('Profiler response exceeds the byte budget');
      }
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    combined.removeEventListener('abort', abort);
    reader?.releaseLock();
    release();
  }
}
