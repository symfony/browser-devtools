/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { api } from '../shared/browser.js';

// Default network-rule engine, used by Chrome and Safari.
// Overridden by platforms/firefox/background/rules-engine.js.
//
// declarativeNetRequest session rules, with
// stable ids derived from the origin so updates replace instead of piling up.
//
// Relocated toolbars get their _wdt requests redirected to empty extension
// resources rather than blocked: a blocked request logs ERR_BLOCKED_BY_CLIENT
// in the page console, an empty 200 keeps the toolbar script quiet.
const KIND_WDT_STYLES = 0;
const KIND_WDT = 1;
const KINDS = 2;

function install() {}

// Session rules outlive the worker, not the browser: each sync reads them
// back and changes only those that differ, most often none.
/** @param {Array<[string, { blockWdt: boolean, base?: string }]>} sites */
async function sync(sites) {
  const wanted = sites.flatMap(([origin, settings]) => rulesFor(origin, settings));
  const existing = await api.declarativeNetRequest.getSessionRules();
  const inPlace = new Map(existing.map((rule) => [rule.id, signature(rule)]));
  const addRules = wanted.filter((rule) => inPlace.get(rule.id) !== signature(rule));
  const kept = new Set(wanted.filter((rule) => !addRules.includes(rule)).map((rule) => rule.id));
  const removeRuleIds = existing.map((rule) => rule.id).filter((id) => !kept.has(id));
  if (addRules.length === 0 && removeRuleIds.length === 0) {
    return;
  }
  await api.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules });
}

// What a rule does, whatever defaults the browser adds when it returns it.
/** @param {chrome.declarativeNetRequest.Rule} rule */
function signature({ priority, action, condition }) {
  return JSON.stringify([
    priority,
    action.type,
    action.redirect?.extensionPath,
    condition.urlFilter,
    [...(condition.resourceTypes ?? [])].sort(),
    [...(condition.initiatorDomains ?? [])].sort(),
  ]);
}

/**
 * @param {string} origin
 * @param {{ blockWdt: boolean, base?: string }} settings
 * @returns {chrome.declarativeNetRequest.Rule[]}
 */
function rulesFor(origin, { blockWdt, base = origin }) {
  /** @type {chrome.declarativeNetRequest.Rule[]} */
  const addRules = [];
  // Only pages of the site's host see the redirect, which would tell other
  // websites the extension is installed. Initiators match by host name, so
  // other ports and subdomains of that host see it too: Safari has no tabIds
  // condition to narrow it further, and Chrome hides its extension id behind
  // a dynamic URL.
  const initiatorDomains = [new URL(origin).hostname];

  if (blockWdt) {
    addRules.push(
      {
        id: ruleId(origin, KIND_WDT_STYLES),
        priority: 2,
        action: { type: 'redirect', redirect: { extensionPath: '/blank.css' } },
        condition: {
          // Select by request type, so no stylesheet can receive the HTML
          // fallback even when its URL differs across Symfony versions.
          urlFilter: `|${base}/_wdt/`,
          resourceTypes: ['stylesheet'],
          initiatorDomains,
        },
      },
      {
        id: ruleId(origin, KIND_WDT),
        priority: 1,
        action: { type: 'redirect', redirect: { extensionPath: '/blank.html' } },
        condition: {
          urlFilter: `|${base}/_wdt/`,
          initiatorDomains,
          resourceTypes: ['xmlhttprequest', 'other', 'script', 'main_frame', 'sub_frame'],
        },
      },
    );
  }

  return addRules;
}

/**
 * @param {string} origin
 * @param {number} kind  One of the KIND_* constants.
 */
function ruleId(origin, kind) {
  let hash = 0;
  for (const char of origin) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  // Rule ids are 32-bit: a billion slots per kind keep collisions unlikely.
  return (hash % 1_000_000_000) * KINDS + kind + 1;
}

export const rules = { install, sync };
