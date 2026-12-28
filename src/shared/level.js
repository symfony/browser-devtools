/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Status color of an entry, shared by the panel, the popup and the badge.
/** @param {import('./model.js').ProfileEntry} entry */
export function levelOf(entry) {
  if (entry.summary?.level === 'red' || entry.summary?.level === 'yellow') {
    return entry.summary.level;
  }
  const status = entry.status ?? 0;
  if (status >= 500) {
    return 'red';
  }
  if (status >= 400) {
    return 'yellow';
  }
  if (status >= 300) {
    return 'blue';
  }
  return entry.status ? 'green' : 'none';
}
