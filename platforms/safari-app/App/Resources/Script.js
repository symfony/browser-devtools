/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

/**
 * The page's globals: `show` is called by the app, `webkit` is injected by WKWebView.
 * @typedef {typeof globalThis & {
 *   show?: (enabled: boolean) => void,
 *   webkit: { messageHandlers: { controller: { postMessage: (message: string) => void } } },
 * }} AppWindow
 */

// Called by ViewController once Safari reports the extension state.
/** @type {AppWindow} */ (globalThis).show = (enabled) => {
  document.body.classList.toggle('state-on', enabled === true);
  document.body.classList.toggle('state-off', enabled === false);
};

document.querySelector('button.open-settings')?.addEventListener('click', () => {
  /** @type {AppWindow} */ (globalThis).webkit.messageHandlers.controller.postMessage('open-settings');
});
