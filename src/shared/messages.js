/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// One-shot messages (runtime.sendMessage) handled by background/hub.js.
export const MSG = {
  SITE_GET: 'site:get',
  SITES_LIST: 'sites:list',
  SITES_UPSERT: 'sites:upsert',
  SITES_REMOVE: 'sites:remove',
  HISTORY_LIST: 'history:list',
  HISTORY_PATCH: 'history:patch',
  HISTORY_CLEAR: 'history:clear',
  ENRICH: 'enrich',
  EXCEPTION_HTML: 'exception:html',
  POLL_NOW: 'poll:now',
  POLL_SITE: 'poll:site',
  TAB_ORIGIN: 'tab:origin',
  PANEL_OPEN: 'panel:open',
};

// Port events pushed from the background to connected DevTools panels.
export const EVENT = {
  HISTORY: 'history',
  ENTRY: 'entry',
  REMOVED: 'removed',
  SITES: 'sites',
};

// Port messages from panels to the background: the site the inspected tab
// shows, whose history the panel then receives.
export const PANEL = {
  WATCH: 'watch',
};

/** @param {number} tabId */
export function panelPortName(tabId) {
  return `panel:${tabId}`;
}

// The iframe name the panel gives the embedded profiler, recognized by
// content/profiler-frame.js.
export const EMBED_FRAME_NAME = 'symfony-devtools-profiler';
