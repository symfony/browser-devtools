/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { MAX_RESPONSE_BYTES } from './limits.js';

// DOMParser documents are inert: scripts never run, images and frames never load.
/**
 * @param {unknown} html
 * @returns {Document | null}
 */
export function parseHtml(html) {
  if (
    typeof html !== 'string' ||
    html.length > MAX_RESPONSE_BYTES ||
    new TextEncoder().encode(html).byteLength > MAX_RESPONSE_BYTES
  ) {
    return null;
  }
  return new DOMParser().parseFromString(html, 'text/html');
}
