/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Profiler icons are untrusted markup. Rebuild only static SVG geometry;
// never attach the parsed document or copy styles, links or event handlers.
const NS = 'http://www.w3.org/2000/svg';
const TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const GEOMETRY = new Set([
  'viewBox',
  'd',
  'points',
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'stroke-width',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'transform',
]);
/** @type {Record<string, string[] | undefined>} */
const ENUMS = {
  'stroke-linecap': ['butt', 'round', 'square'],
  'stroke-linejoin': ['miter', 'round', 'bevel'],
  'fill-rule': ['nonzero', 'evenodd'],
  'clip-rule': ['nonzero', 'evenodd'],
};

/** @param {string|null} markup */
export function safeSvg(markup) {
  if (typeof markup !== 'string' || markup.length > 32768 || /<!DOCTYPE|<!ENTITY/i.test(markup)) {
    return null;
  }
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  if (
    doc.querySelector('parsererror') ||
    doc.documentElement.localName !== 'svg' ||
    doc.querySelectorAll('*').length > 256
  ) {
    return null;
  }
  /**
   * @param {Element} source
   * @returns {SVGElement|null}
   */
  function copy(source) {
    if ((source.namespaceURI !== NS && source.namespaceURI !== null) || !TAGS.has(source.localName)) {
      return null;
    }
    const node = document.createElementNS(NS, source.localName);
    for (const { name, value } of source.attributes) {
      if (
        (GEOMETRY.has(name) && /^[a-z0-9\s.,()+%-]*$/i.test(value)) ||
        (['fill', 'stroke'].includes(name) && /^(none|currentColor|#[0-9a-f]{3,8})$/i.test(value)) ||
        ENUMS[name]?.includes(value)
      ) {
        node.setAttribute(name, value);
      }
    }
    for (const child of source.children) {
      const clean = copy(child);
      if (clean) {
        node.append(clean);
      }
    }
    return node;
  }
  return copy(doc.documentElement);
}
