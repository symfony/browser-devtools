/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { MAX_SUMMARY_BYTES } from '../../shared/limits.js';
import { editorLink } from '../client.js';
import selectors from './selectors.js';

const LEVELS = ['none', 'green', 'yellow', 'red'];

/** @typedef {import('../../shared/model.js').ToolbarSummary} ToolbarSummary */
/** @typedef {ToolbarSummary['level']} ToolbarLevel */
/** @typedef {keyof typeof selectors.labels} LabelGroup */
/** @typedef {{ href: string|null, title: string, text: string }} ToolbarLink */
/** @typedef {{ label: string, value: string, link: ToolbarLink|null }} ToolbarPiece */
/** @typedef {{ name: string, level: ToolbarLevel, value: string|null, pieces: ToolbarPiece[] }} ToolbarBlock */

// Parses a _wdt/{token} fragment. Needs a DOM, so it runs where there is
// one: Firefox background pages, the panel and the popup.
/** @param {Document|null} doc */
export function parseToolbar(doc) {
  if (!doc) {
    return null;
  }
  const elements = doc.querySelectorAll(selectors.block);
  if (elements.length > 128) {
    return null;
  }
  const parsed = [...elements].map(parseBlock);
  if (parsed.some((block) => block === null)) {
    return null;
  }
  const blocks = parsed.filter((block) => block !== null);
  /** @param {string} name */
  const block = (name) => blocks.find((b) => b.name === name) ?? null;
  /**
   * @param {ToolbarBlock|null} b
   * @param {LabelGroup} labels
   */
  const find = (b, labels) => b?.pieces.find((p) => selectors.labels[labels].includes(p.label.toLowerCase()));
  /**
   * @param {ToolbarBlock|null} b
   * @param {LabelGroup} labels
   */
  const piece = (b, labels) => find(b, labels)?.value ?? null;
  /**
   * @param {ToolbarBlock|null} b
   * @param {LabelGroup} labels
   */
  const link = (b, labels) => find(b, labels)?.link ?? null;

  const request = block('request');
  // Symfony's memory collector links to the time panel and uses its name.
  const time = blocks.find((b) => piece(b, 'totalTime') !== null) ?? block('time');
  const memory = blocks.find((b) => piece(b, 'peakMemory') !== null) ?? block('memory');
  const db = block('db');
  const logger = block('logger');
  const twig = block('twig');
  const controllerLink = link(request, 'controller');
  const templateLink = link(twig, 'entryView');

  const summary = {
    route: piece(request, 'route'),
    controller: controllerName(piece(request, 'controller'), controllerLink),
    controllerLink: editorLink(controllerLink?.href),
    template: templateLink?.text ? { name: templateLink.text, link: editorLink(templateLink.href) } : null,
    // file:// links mean Symfony has no editor configured (SYMFONY_IDE).
    editorUnset: [controllerLink, templateLink].some((link) => link?.href?.startsWith('file:')),
    timeMs: number(time?.value),
    memoryMiB: number(piece(memory, 'peakMemory')),
    queryCount: number(db?.value),
    deprecations: number(piece(logger, 'deprecations')),
    logErrors: number(piece(logger, 'errors')),
    level: worstLevel(blocks),
  };
  return new TextEncoder().encode(JSON.stringify(summary)).byteLength <= MAX_SUMMARY_BYTES ? summary : null;
}

/**
 * @param {Element} el
 * @returns {ToolbarBlock|null}
 */
function parseBlock(el) {
  const classes = [...el.classList];
  const name =
    classes.find((c) => c.startsWith(selectors.blockNamePrefix))?.slice(selectors.blockNamePrefix.length) ?? 'unknown';
  const level =
    classes.find((c) => c.startsWith(selectors.statusPrefix))?.slice(selectors.statusPrefix.length) ?? 'none';

  const nodes = el.querySelectorAll(selectors.piece);
  if (nodes.length > 64 || el.textContent.length > 32768) {
    return null;
  }
  const pieces = [...nodes]
    .map((p) => {
      const anchor = /** @type {HTMLAnchorElement|null} */ (p.querySelector(`${selectors.pieceValue} a[href]`));
      return {
        label: p.querySelector(selectors.pieceLabel)?.textContent.trim() ?? '',
        value: p.querySelector(selectors.pieceValue)?.textContent.trim() ?? '',
        link: anchor
          ? { href: anchor.getAttribute('href'), title: anchor.title, text: anchor.textContent.trim() }
          : null,
      };
    })
    .filter((p) => p.label !== '');

  return {
    name,
    level: LEVELS.includes(level) ? /** @type {ToolbarLevel} */ (level) : 'none',
    value: el.querySelector(selectors.value)?.textContent.trim() ?? null,
    pieces,
  };
}

// The toolbar abbreviates "App\\Controller\\DemoController :: home" and keeps
// the class in the link title; put the two back together.
/**
 * @param {string|null} text
 * @param {ToolbarLink|null} link
 */
function controllerName(text, link) {
  if (!link?.title) {
    return text;
  }
  const method = link.text.split('::')[1]?.trim();
  return method ? `${link.title}::${method}` : link.title;
}

/** @param {string|null|undefined} text */
function number(text) {
  const match = text?.match(/-?\d+(?:[.,]\d+)?/);
  return match ? Number(match[0].replace(',', '.')) : null;
}

/**
 * @param {ToolbarBlock[]} blocks
 * @returns {ToolbarLevel}
 */
function worstLevel(blocks) {
  return blocks.reduce(
    (worst, b) => (LEVELS.indexOf(b.level) > LEVELS.indexOf(worst) ? b.level : worst),
    /** @type {ToolbarLevel} */ ('none'),
  );
}
