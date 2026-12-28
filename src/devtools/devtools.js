/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

const api = globalThis.browser ?? globalThis.chrome;

// Paths start with "/" so browsers resolve them from the extension root.
api.devtools.panels.create('Symfony', '/icons/icon-32.png', '/devtools/panel.html', () => {});
