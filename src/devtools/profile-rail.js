/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { one } from '../shared/dom.js';
import { safeSvg } from '../shared/svg.js';

/** @typedef {import('../shared/model.js').ProfilerPanel} ProfilerPanel */

// Shown until the embedded profiler reports the real menu of the profile.
export const DEFAULT_PANELS = /** @type {ProfilerPanel[]} */ (
  [
    { name: 'request', label: 'Request' },
    { name: 'time', label: 'Perf' },
    { name: 'logger', label: 'Logs' },
    { name: 'db', label: 'Doctrine' },
    { name: 'twig', label: 'Twig' },
    { name: 'router', label: 'Routing' },
    { name: 'config', label: 'Config' },
  ].map((p) => ({ ...p, count: null, level: 'none', disabled: false, icon: null }))
);

// Preserve nodes, icons and geometry while another profile's menu is loading.
const railIcons = new WeakMap();

// The profiler panels of the selected profile, one button each.
/**
 * @param {HTMLElement} rail
 * @param {ProfilerPanel[]} panels
 * @param {string} current The panel shown.
 */
export function drawRail(rail, panels, current) {
  const buttons = /** @type {HTMLButtonElement[]} */ ([...rail.children]);
  const existing = new Map(buttons.map((button) => [button.dataset.panel, button]));
  const names = new Set(panels.map((panel) => panel.name));
  for (const [name, button] of existing) {
    if (name === undefined || !names.has(name)) {
      button.remove();
    }
  }
  for (const [index, panel] of panels.entries()) {
    let button = existing.get(panel.name);
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.dataset.panel = panel.name;
      button.innerHTML = '<span class="rail-icon"></span><span class="label"></span><span class="count" hidden></span>';
    }
    button.className = `rail-item level-${panel.level}${panel.disabled ? ' disabled' : ''}${panel.name === current ? ' selected' : ''}`;
    button.title = panel.count ? `${panel.label} (${panel.count})` : panel.label;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-current', panel.name === current ? 'page' : 'false');
    if (railIcons.get(button) !== panel.icon) {
      const svg = safeSvg(panel.icon);
      one(button, '.rail-icon').replaceChildren(...(svg ? [svg] : []));
      railIcons.set(button, panel.icon);
    }
    one(button, '.label').textContent = shortLabel(panel.label);
    const count = one(button, '.count');
    count.hidden = !panel.count;
    count.textContent = panel.count ?? '';
    if (rail.children[index] !== button) {
      rail.insertBefore(button, rail.children[index] ?? null);
    }
  }
}

/** @param {string} label */
function shortLabel(label) {
  return SHORT_LABELS.get(label) ?? label;
}

// The menu comes from the embedded page: a Map has no inherited names.
const SHORT_LABELS = new Map([
  ['Request / Response', 'Request'],
  ['Performance', 'Perf'],
  ['Configuration', 'Config'],
  ['Translation', 'Trans'],
  ['Serializer', 'Serial.'],
  ['Validator', 'Valid.'],
  ['HTTP Client', 'HTTP'],
]);
