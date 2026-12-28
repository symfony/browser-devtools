/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { parseToolbar } from '../profiler/parsers/toolbar.js';
import { parseHtml } from './html.js';
import { MSG } from './messages.js';
import { send } from './messaging.js';

// Chrome workers cache HTML; the first extension page with a DOM parses it.
/** @param {import('./model.js').ProfileEntry} entry
 * @returns {Promise<import('./model.js').ProfileEntry>}
 */
export async function summarizeEntry(entry) {
  const enriched = await send(MSG.ENRICH, { token: entry.token, origin: entry.origin });
  if (!enriched?.toolbarHtml || enriched.summary) {
    return enriched ?? entry;
  }
  const summary = parseToolbar(parseHtml(enriched.toolbarHtml));
  if (!summary) {
    return enriched;
  }
  const saved = await send(MSG.HISTORY_PATCH, { token: entry.token, origin: entry.origin, fields: { summary } });
  return saved ?? enriched;
}
