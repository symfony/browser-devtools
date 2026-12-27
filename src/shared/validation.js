/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { MAX_SUMMARY_BYTES } from './limits.js';

// Validate data crossing from page/content contexts into extension pages.

// A string these checks accepted. Marked types, not plain strings, so that a
// string a check refuses stays a string to the type checker.
/** @typedef {string & { readonly checked: 'token' }} Token */
/** @typedef {string & { readonly checked: 'panel' }} PanelName */
/** @typedef {string & { readonly checked: 'origin' }} Origin */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Repeated by content/profiler-frame.js, which cannot import modules.
export const TOKEN_PATTERN = '[a-z0-9]{6,64}';
const TOKEN = new RegExp(`^${TOKEN_PATTERN}$`, 'i');

/**
 * @param {unknown} value
 * @returns {value is Token}
 */
export function isToken(value) {
  return typeof value === 'string' && TOKEN.test(value);
}

/**
 * @param {unknown} value
 * @returns {value is PanelName}
 */
export function isPanelName(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    [...value].every((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 32 && code !== 127;
    })
  );
}

/**
 * @param {unknown} value
 * @returns {value is Origin}
 */
export function isOrigin(value) {
  const url = typeof value === 'string' && URL.parse(value);
  return Boolean(url && ['http:', 'https:'].includes(url.protocol) && url.origin === value);
}

/**
 * @param {unknown} value
 * @param {number} max
 */
function text(value, max) {
  return typeof value === 'string' && value.length <= max;
}

/** @param {unknown} panels */
export function validPanels(panels) {
  return (
    Array.isArray(panels) &&
    panels.length <= 128 &&
    withinPayloadBudget(panels) &&
    new Set(panels.map((panel) => panel?.name)).size === panels.length &&
    panels.every(
      (panel) =>
        isRecord(panel) &&
        isPanelName(panel.name) &&
        text(panel.label, 256) &&
        (panel.count === null || text(panel.count, 64)) &&
        typeof panel.level === 'string' &&
        ['none', 'green', 'blue', 'yellow', 'red'].includes(panel.level) &&
        typeof panel.disabled === 'boolean' &&
        (panel.icon === null || text(panel.icon, 32768)),
    )
  );
}

/** @param {unknown} patch */
export function validSitePatch(patch) {
  if (!isRecord(patch) || Object.keys(patch).length === 0) {
    return false;
  }
  return Object.entries(patch).every(([key, value]) => {
    if (key === 'enabled' || key === 'hideToolbar') {
      return typeof value === 'boolean';
    }
    if (key === 'poll' || key === 'alerts') {
      return (
        isRecord(value) &&
        Object.entries(value).every(
          ([name, field]) => name === (key === 'poll' ? 'enabled' : 'on5xx') && typeof field === 'boolean',
        )
      );
    }
    return false;
  });
}

// Summaries are parsed in extension pages, never accepted from content scripts.
// Bound their JSON shape and reject keys that can alter record prototypes.
/**
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {boolean}
 */
function boundedData(value, depth = 0) {
  if (depth > 8) {
    return false;
  }
  if (value === null || typeof value === 'boolean') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value === 'string') {
    return value.length <= 32768;
  }
  if (Array.isArray(value)) {
    return value.length <= 512 && value.every((item) => boundedData(item, depth + 1));
  }
  return (
    isRecord(value) &&
    Object.keys(value).length <= 64 &&
    Object.entries(value).every(
      ([key, item]) => !['__proto__', 'prototype', 'constructor'].includes(key) && boundedData(item, depth + 1),
    )
  );
}

/** @param {unknown} fields */
export function validHistoryPatch(fields) {
  return (
    isRecord(fields) &&
    Object.keys(fields).length > 0 &&
    withinPayloadBudget(fields) &&
    Object.entries(fields).every(([key, value]) =>
      key === 'panels'
        ? validPanels(value)
        : ['summary', 'exception'].includes(key) && isRecord(value) && boundedData(value),
    )
  );
}

/** @param {unknown} value */
function withinPayloadBudget(value) {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_SUMMARY_BYTES;
  } catch {
    // Not serializable (a cycle, a BigInt): not a payload to accept.
    return false;
  }
}
