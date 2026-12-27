/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Tokens are unique only within their application's profiler.
/**
 * @param {string} origin
 * @param {string} token
 */
export function profileId(origin, token) {
  return `${origin}|${token}`;
}
