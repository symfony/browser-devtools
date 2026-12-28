/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Hides toolbar markup as it appears. Network rules handle requests that
// execute before settings arrive or before the mutation observer runs.
(async () => {
  const api = globalThis.browser ?? globalThis.chrome;
  let response;
  try {
    response = await api.runtime.sendMessage({ type: 'site:get', origin: location.origin });
  } catch {
    // The extension was reloaded or removed under the page: its network rules,
    // if any are left, still keep the toolbar out.
    return;
  }
  const site = response?.result;
  if (!site?.enabled || !site.hideToolbar) {
    return;
  }

  const style = document.createElement('style');
  style.dataset.symfonyDevtools = 'hide-toolbar';
  // Keep the hiding rule when FrankenPHP reconciles styles after window.load.
  style.setAttribute('data-frankenphp-hot-reload-preserve', '');
  style.textContent = '.sf-toolbar, [id^="sfwdt"], .sf-minitoolbar { display: none !important; }';
  (document.head ?? document.documentElement).append(style);

  /** @param {Element} node */
  const isToolbarScript = (node) =>
    node.tagName === 'SCRIPT' && !(/** @type {HTMLScriptElement} */ (node).src) && node.textContent.includes('sfwdt');
  /** @param {Element} node */
  const isToolbarStyle = (node) =>
    node.tagName === 'LINK' && /** @type {HTMLLinkElement} */ (node).href.includes('/_wdt/');
  /** @param {Element} node */
  const isToolbarMarkup = (node) => node.id?.startsWith('sfwdt') || node.classList?.contains('sf-toolbar');

  // Added nodes include text and comments; only elements go past the nodeType check.
  /** @param {Node} node */
  const neutralize = (node) => {
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    const element = /** @type {Element} */ (node);
    if (isToolbarScript(element)) {
      /** @type {HTMLScriptElement} */ (element).type = 'text/plain';
      element.remove();
    } else if (isToolbarStyle(element) || isToolbarMarkup(element)) {
      element.remove();
    }
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach(neutralize);
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.querySelectorAll('script, link, [id^="sfwdt"], .sf-toolbar').forEach(neutralize);
  window.addEventListener('load', () => observer.disconnect(), { once: true });
})();
