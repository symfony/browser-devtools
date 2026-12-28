/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { api } from './browser.js';

/**
 * @param {string} type  One of the MSG values.
 * @param {object} [payload]
 */
export async function send(type, payload = {}) {
  const response = await api.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) {
    throw new Error(response?.error ?? `No response for ${type}`);
  }
  return response.result;
}
