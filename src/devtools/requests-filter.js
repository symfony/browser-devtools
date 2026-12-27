/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Free text matches path, route and token. Words like 500, 4xx, post, xhr,
// page, polled, error narrow by status, method, type and source. Up to three
// digits match the start of the status while typing: 3, 30, 303. Tokens are
// at least six characters, so a short number never means a token.
/** @param {import('../shared/model.js').ProfileEntry} entry
 * @param {string} query
 */
export function matchesQuery(entry, query) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((term) => {
    if (/^[1-5]xx$/.test(term)) {
      return Math.floor((entry.status ?? 0) / 100) === Number(term[0]);
    }
    if (/^\d{1,3}$/.test(term)) {
      return String(entry.status ?? '').startsWith(term);
    }
    if (term === 'error' || term === 'errors') {
      return (entry.status ?? 0) >= 400 || (entry.summary?.logErrors ?? 0) > 0;
    }
    if (['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(term)) {
      return entry.method?.toLowerCase() === term;
    }
    if (term === 'xhr' || term === 'fetch') {
      return entry.type === 'xmlhttprequest';
    }
    if (term === 'page' || term === 'doc') {
      return entry.type === 'main_frame';
    }
    if (term === 'polled' || term === 'cli') {
      return entry.source === 'polled';
    }
    const haystack = `${entry.url} ${entry.summary?.route ?? ''} ${entry.token}`.toLowerCase();
    return haystack.includes(term);
  });
}
