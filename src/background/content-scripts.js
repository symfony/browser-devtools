/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { api } from '../shared/browser.js';
import { matchesDefaultHost, sitePattern } from '../shared/defaults.js';

// Static registrations cover default hosts. Optional hosts are registered
// only while configured, enabled and permitted by the user.
/** @type {chrome.scripting.RegisteredContentScript[]} */
const DEFINITIONS = [
  { id: 'custom-hide-toolbar', js: ['content/hide-toolbar.js'], runAt: 'document_start' },
  {
    id: 'custom-profiler-frame',
    js: ['content/profiler-frame.js'],
    runAt: 'document_start',
    allFrames: true,
  },
];
const IDS = DEFINITIONS.map(({ id }) => id);

/** @param {{ sites: Pick<ReturnType<typeof import('./sites.js').createSites>, 'load'|'all'> }} dependencies */
export function createContentScripts({ sites }) {
  let pending = Promise.resolve();
  function sync() {
    // The previous run already reported its failure to its caller; the queue goes on.
    pending = pending
      .catch(() => {})
      .then(async () => {
        await sites.load();
        /** @type {Set<string>} */
        const matches = new Set();
        for (const site of sites.all()) {
          const url = URL.parse(site.origin);
          if (!site.enabled || !url || matchesDefaultHost(url.hostname)) {
            continue;
          }
          // Match patterns cover every port; each script checks the exact origin.
          const pattern = sitePattern(site.origin);
          if (await api.permissions.contains({ origins: [pattern] })) {
            matches.add(pattern);
          }
        }
        const existing = await api.scripting.getRegisteredContentScripts({ ids: IDS });
        if (matches.size === 0) {
          if (existing.length) {
            await api.scripting.unregisterContentScripts({ ids: existing.map(({ id }) => id) });
          }
          return;
        }
        for (const definition of DEFINITIONS) {
          const script = { ...definition, matches: [...matches].sort(), persistAcrossSessions: true };
          // Dynamic registration has no include_globs. Restrict profiler paths
          // with match patterns, retaining prefixes used by mounted applications.
          if (script.id === 'custom-profiler-frame') {
            script.matches = script.matches.map((pattern) => pattern.replace(/\/\*$/, '/*_profiler/*'));
          }
          const current = existing.find(({ id }) => id === script.id);
          // A woken worker finds them registered already, most often unchanged.
          if (current && sameScript(current, script)) {
            continue;
          }
          if (current) {
            await api.scripting.updateContentScripts([script]);
          } else {
            await api.scripting.registerContentScripts([script]);
          }
        }
      });
    return pending;
  }
  function install() {
    const update = () => sync().catch((error) => console.error('Content script registration failed', error));
    api.permissions.onAdded.addListener(update);
    api.permissions.onRemoved.addListener(update);
  }
  return { install, sync };
}

/**
 * @param {chrome.scripting.RegisteredContentScript} current
 * @param {chrome.scripting.RegisteredContentScript} wanted
 */
function sameScript(current, wanted) {
  /** @param {chrome.scripting.RegisteredContentScript} script */
  const shape = (script) =>
    JSON.stringify([
      [...(script.matches ?? [])].sort(),
      script.js ?? [],
      script.runAt ?? 'document_idle',
      Boolean(script.allFrames),
      script.persistAcrossSessions !== false,
    ]);
  return shape(current) === shape(wanted);
}
