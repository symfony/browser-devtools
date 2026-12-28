/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { pathOf } from '../shared/format.js';
import { levelOf } from '../shared/level.js';

/** @typedef {import('../shared/model.js').ProfileEntry} ProfileEntry */

// The panel's list of requests, one row each. A row is drawn again only when
// its entry changed: entries are replaced, never mutated, when the worker or
// an enrichment updates them.
/** @param {HTMLElement} container */
export function createRequestRows(container) {
  /** @type {Map<string, {entry: ProfileEntry, row: HTMLElement}>} Rows drawn by the last call. */
  let rows = new Map();

  /**
   * @param {ProfileEntry[]} entries
   * @param {string|null} selectedId
   */
  function draw(entries, selectedId) {
    const kept = new Map();
    const nodes = entries.map((entry) => {
      const drawn = rows.get(entry.id);
      const row = drawn && drawn.entry === entry ? drawn.row : renderRow(entry);
      kept.set(entry.id, { entry, row });
      const selected = entry.id === selectedId;
      row.classList.toggle('selected', selected);
      row.setAttribute('aria-selected', String(selected));
      return row;
    });
    rows = kept;
    const children = container.children;
    if (nodes.length !== children.length || nodes.some((node, index) => node !== children[index])) {
      container.replaceChildren(...nodes);
    }
  }

  return { draw };
}

/** @param {ProfileEntry} entry */
function renderRow(entry) {
  const row = document.createElement('div');
  row.className = `entry level-${levelOf(entry)}`;
  row.id = `entry-${entry.id}`;
  row.dataset.id = entry.id;
  row.setAttribute('role', 'option');
  row.title = `${entry.url}\ntoken ${entry.token}`;

  const status = document.createElement('span');
  status.className = 'status';
  if (entry.source === 'polled') {
    status.innerHTML =
      '<svg class="icon" viewBox="0 0 16 16" role="img" aria-label="Polled from the profiler"><path d="M2.5 3.5h11v9h-11zM5 7l2 1.5L5 10M8 10h3" /></svg>';
  } else {
    status.textContent = String(entry.status ?? '…');
  }

  const method = document.createElement('span');
  method.className = 'method';
  method.textContent = entry.method ?? '';

  const path = document.createElement('span');
  path.className = 'path';
  const url = document.createElement('span');
  url.className = 'url';
  url.textContent = pathOf(entry.url) || entry.token;
  path.append(url);
  if (entry.summary?.route) {
    const route = document.createElement('span');
    route.className = 'route';
    route.textContent = entry.summary.route;
    path.append(route);
  }

  const time = document.createElement('span');
  time.className = 'time';
  const ms = entry.summary?.timeMs ?? entry.headersMs;
  if (ms != null) {
    time.append(String(ms), unit('ms'));
    time.title = entry.summary?.timeMs != null ? 'Symfony execution time' : 'Time to response headers';
  }

  row.append(status, method, path, time);
  return row;
}

/** @param {string} text */
function unit(text) {
  const span = document.createElement('span');
  span.className = 'unit';
  span.textContent = text;
  return span;
}
