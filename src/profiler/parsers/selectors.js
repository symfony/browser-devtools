/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Selectors for the toolbar fragment served by _wdt/{token}, as rendered by
// Symfony 8.2. When a later version changes the templates, this is the file
// to adjust; the parser returns nulls for anything it no longer recognizes.
export default {
  block: '.sf-toolbar-block',
  blockNamePrefix: 'sf-toolbar-block-',
  statusPrefix: 'sf-toolbar-status-',
  value: '.sf-toolbar-value',
  piece: '.sf-toolbar-info-piece',
  pieceLabel: 'b',
  pieceValue: 'span',
  labels: {
    route: ['route name', 'route'],
    controller: ['controller'],
    entryView: ['entry view'],
    deprecations: ['deprecations'],
    errors: ['errors'],
    peakMemory: ['peak memory usage'],
    totalTime: ['total time'],
  },
};
