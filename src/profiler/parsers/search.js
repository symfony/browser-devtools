/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Parses _profiler/search/results into entries. String-based on purpose:
// it runs in the background worker, where Chrome offers no DOMParser.

import { MAX_SEARCH_RESULTS } from '../../shared/limits.js';

const TOKEN_RE = /_profiler\/([a-z0-9]{6,64})(?:[?"'#/\s]|$)/i;
const CELL_RE = /<td[^>]*>([\s\S]*?)<\/td>/gi;

/** @param {string} html */
export function parseSearchResults(html) {
  const rows = html.split(/<tr[\s>]/i).slice(1);
  const entries = [];

  for (const row of rows) {
    if (entries.length >= MAX_SEARCH_RESULTS) {
      break;
    }
    const tokenMatch = row.match(TOKEN_RE);
    if (!tokenMatch) {
      continue;
    }
    const cells = [...row.matchAll(CELL_RE)].map((m) => textContent(m[1]));
    if (cells.length < 4) {
      continue;
    }

    // The status cell may also hold indicator badges (logs, exception) whose
    // icon titles read as text: "200 Logger".
    const status = cells.map((c) => c.match(/^(\d{3})(?:\s|$)/)?.[1]).find(Boolean);
    // The datetime attribute carries the exact time; the text, kept as a
    // fallback, is in the server's time zone.
    const exact = Date.parse(row.match(/<time\b[^>]*\bdatetime="([^"]+)"/i)?.[1] ?? '');
    const time = cells.find((c) => /\d{1,2}-[A-Za-z]{3}-\d{4}/.test(c)) ?? null;
    entries.push({
      token: tokenMatch[1].toLowerCase(),
      status: status ? Number(status) : null,
      method: cells.find((c) => /^[A-Z]{3,8}$/.test(c)) ?? null,
      url: cells.find((c) => /^https?:\/\//i.test(c) || c.startsWith('/')) ?? null,
      startedAt: Number.isFinite(exact) ? exact : timestamp(time),
    });
  }

  return entries;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// The profiler prints "16-Oct-2026 10:14:02" in the server's time zone,
// read here as local time: older profilers give no exact time.
/** @param {string|null} time */
export function timestamp(time) {
  const match = time?.match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  // Without a match, indexOf(undefined) is -1.
  const month = MONTHS.indexOf(/** @type {string} */ (match?.[2].toLowerCase()));
  if (!match || month === -1) {
    return null;
  }
  const [, day, , year, hours = '0', minutes = '0', seconds = '0'] = match;
  return new Date(Number(year), month, Number(day), Number(hours), Number(minutes), Number(seconds)).getTime();
}

// A Map: names an object inherits, such as constructor, are not entities.
const ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);

// Twig escapes with htmlspecialchars(): named entities plus numeric ones such as &#039;.
/**
 * @param {string} entity
 * @param {string} name
 */
function decodeEntity(entity, name) {
  if (name[0] !== '#') {
    return ENTITIES.get(name) ?? entity;
  }
  const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

/** @param {string} fragment */
function textContent(fragment) {
  return fragment
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, decodeEntity)
    .replace(/\s+/g, ' ')
    .trim();
}
