/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Path and query of a request URL, or the text itself when it is not a URL.
/** @param {string|null|undefined} url */
export function pathOf(url) {
  const parsed = URL.parse(url ?? '');
  return parsed ? parsed.pathname + parsed.search : (url ?? '');
}

// One line of a profile's figures: "home · 12ms · 4 MiB · 3 queries".
/** @param {import('./model.js').ToolbarSummary} summary */
export function summaryLine(summary) {
  const s = summary;
  return [
    s.route,
    s.timeMs != null ? `${s.timeMs}ms` : null,
    s.memoryMiB != null ? `${s.memoryMiB} MiB` : null,
    s.queryCount != null ? `${s.queryCount} ${s.queryCount === 1 ? 'query' : 'queries'}` : null,
    s.deprecations ? `${s.deprecations} deprecation${s.deprecations === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
