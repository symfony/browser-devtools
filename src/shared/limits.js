/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Application budgets, measured in UTF-8 bytes where a byte limit is named.
export const MAX_RESPONSE_BYTES = 1024 * 1024;
export const MAX_ENTRY_BYTES = 2 * 1024 * 1024;
export const MAX_HISTORY_BYTES = 32 * 1024 * 1024;
export const MAX_ORIGIN_HISTORY_BYTES = 8 * 1024 * 1024;
export const MAX_ORIGIN_ENTRIES = 200;
export const MAX_HISTORY_ENTRIES = 500;
export const MAX_HISTORY_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_SUMMARY_BYTES = 256 * 1024;
export const MAX_CONCURRENT_FETCHES = 4;
export const MAX_QUEUED_FETCHES = 32;
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_SEARCH_RESULTS = 20;
// Saved sites past which a new site that answers with a token is refused:
// neither saved nor recorded. The sites the user adds are always saved.
export const MAX_DISCOVERED_SITES = 50;
