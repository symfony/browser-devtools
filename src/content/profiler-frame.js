/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Runs in every frame of _profiler/* pages on watched hosts, and acts only
// when the frame was opened by the extension's own panel (its iframe is
// named). The page then loses its header, status hero and left menu, which
// the panel already shows, and reports its collector menu (labels, counts,
// icons) and its location so the panel stays in sync with navigation that
// happens inside the page.
(async () => {
  const api = globalThis.browser ?? globalThis.chrome;
  // A page can name its own window: the frame must also sit in the panel,
  // which Chrome and Safari tell through the parent's origin. Safari writes
  // the extension's UUID in upper case in runtime.getURL, in lower case in
  // origins.
  const root = api.runtime.getURL('/');
  const parent = location.ancestorOrigins?.[0];
  if (
    window.name !== 'symfony-devtools-profiler' ||
    window.parent === window ||
    (parent && `${parent}/`.toLowerCase() !== root.toLowerCase())
  ) {
    return;
  }

  // The profiler opens each profile on the first tab of each group (Request,
  // Response, Cookies…). The panel's frame reopens the tab last chosen in the
  // same panel, by its label, unless that profile has it disabled.
  const tabsKey = `symfony-devtools.tabs.${new URLSearchParams(location.search).get('panel') ?? 'request'}`;
  /** @param {Element} button */
  const tabLabel = (button) =>
    [...button.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join('')
      .trim() || button.textContent.trim();
  const tabBars = () => [...document.querySelectorAll('.tab-navigation')];
  const restoreTabs = () => {
    let labels;
    try {
      labels = JSON.parse(sessionStorage.getItem(tabsKey) ?? '[]');
    } catch {
      // Storage unavailable or written by someone else: the tabs open as the profiler opens them.
      return;
    }
    for (const [index, bar] of tabBars().entries()) {
      const buttons = /** @type {HTMLButtonElement[]} */ ([...bar.querySelectorAll('.tab-control')]);
      const button = buttons.find((tab) => tabLabel(tab) === labels[index]);
      if (button && !button.disabled && !button.classList.contains('active')) {
        button.click();
      }
    }
  };
  /** @param {MouseEvent | KeyboardEvent} event */
  const rememberTabs = (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('.tab-navigation .tab-control')) {
      return;
    }
    const labels = tabBars().map((bar) => {
      const active = bar.querySelector('.tab-control.active');
      return active ? tabLabel(active) : null;
    });
    try {
      sessionStorage.setItem(tabsKey, JSON.stringify(labels));
    } catch {
      // storage unavailable: tabs reset with each profile
    }
  };
  // The profiler's own listeners, on the tabs, have run by then.
  document.addEventListener('click', rememberTabs);
  document.addEventListener('keydown', rememberTabs);

  // The profiler builds its tabs, table filters and toggles once the document
  // is parsed, which reflows the page: the bare page would flash in between,
  // a "Request" heading in place of the tab bar. Show the page once built: the
  // profiler starts on DOMContentLoaded, so the next task comes after it.
  const cloak = document.createElement('style');
  cloak.textContent = 'html { visibility: hidden; }';
  (document.head ?? document.documentElement).append(cloak);
  const reveal = () =>
    setTimeout(() => {
      restoreTabs();
      cloak.remove();
    }, 0);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', reveal, { once: true });
  } else {
    reveal();
  }

  const style = document.createElement('style');
  style.dataset.symfonyDevtools = 'embedded';
  // Added before the settings arrive: added later, it would restyle a page
  // already drawn, and the profiler's transitions would show the change.
  // Scaled down to fit a DevTools pane, with the page's own chrome removed
  // and its dotted backdrop flattened. Dark surfaces are tuned for DevTools;
  // the profiler still owns its theme selection and semantic status colors.
  style.textContent = `
    html { zoom: 0.75; }
    #header, #summary, #sidebar { display: none !important; }
    body { background-image: none !important; }
    * { scrollbar-width: thin; scrollbar-color: transparent transparent; }
    :hover { scrollbar-color: rgb(140 140 140 / 0.4) transparent; }
    .container { max-width: none !important; padding: 0 10px 0 6px !important; }
    #content { padding-top: 8px !important; }
    #collector-wrapper { flex: 1 1 100% !important; }
    #main #collector-content > h2:first-of-type { margin-top: 4px !important; }
    h1, h2, h3, h4 { font-weight: 400 !important; }
    h2 { font-size: 22px !important; }
    h3 { font-size: 17px !important; }
    .sf-tabs .tab-navigation { margin-top: 8px; }
    /* The tab reopened from the last profile must not fade in once shown. */
    .tab-navigation .tab-control { transition: none !important; }

    /* Higher specificity keeps these tokens ahead of the profiler stylesheet,
       which may load after this document-start content script. */
    .theme-dark.theme-dark {
      --page-background: #18191b;
      --h2-border-color: #303238;
      --table-background: var(--page-background);
      --table-header: #202124;
      --table-border-color: #303238;
      --table-header-border-color: #303238;
      --metric-border-color: #303238;
      --metric-label-background: #282a2e;
      --heading-code-background: #202124;
      --form-input-border-color: #3c4043;
      --button-background: #282a2e;
      --button-border-color: #3c4043;
      --button-box-shadow: none;
      --button-color: #e3e5e8;
      --button-active-background: #34373c;
      --tab-background: #202124;
      --tab-border-color: #34373c;
      --tab-active-border-color: #454950;
      --tab-active-background: #34373c;
      --tab-active-color: #f1f3f4;
      --tab-disabled-background: #18191b;
      --code-block-background: #151618;
      --log-filter-active-num-color: #93c5fd;
    }
    .theme-dark #collector-wrapper h2,
    .theme-dark #main #collector-content > h2:first-of-type {
      box-shadow: 0 1px 0 var(--h2-border-color) !important;
    }
    .theme-dark .tab-navigation,
    .theme-dark .sf-tabs-sm .tab-navigation {
      box-shadow: inset 0 0 0 1px var(--tab-border-color) !important;
    }
    .theme-dark .log-filters .log-filter .log-filter-content {
      background: #202124;
      box-shadow: 0 4px 12px rgb(0 0 0 / 0.35);
    }
  `;
  (document.head ?? document.documentElement).append(style);

  try {
    const response = await api.runtime.sendMessage({ type: 'site:get', origin: location.origin });
    if (!response?.result?.enabled) {
      cloak.remove();
      style.remove();
      return;
    }
  } catch {
    // The extension was reloaded or removed under the page: leave the profiler as it is.
    cloak.remove();
    style.remove();
    return;
  }

  const location_ = () => {
    // The token pattern of shared/validation.js, which content scripts cannot import.
    const match = location.pathname.match(/\/_profiler\/([a-z0-9]{6,64})(?:\/|$)/i);
    return {
      token: match?.[1] ?? null,
      panel: new URLSearchParams(location.search).get('panel') ?? 'request',
    };
  };

  const report = () => {
    const { token, panel } = location_();
    if (!token) {
      return;
    }
    // Keep within the limits the panel validates (shared/validation.js), so one
    // unusual menu item never makes it drop the whole report.
    const names = new Set();
    const panels = [];
    for (const li of document.querySelectorAll('#menu-profiler > li')) {
      const name = li.classList[0];
      if (!name || names.has(name) || panels.length === 128) {
        continue;
      }
      names.add(name);
      const label = li.querySelector('.label');
      const level = label?.className.match(/label-status-(error|warning)/)?.[1] ?? null;
      const icon = li.querySelector('.icon svg')?.outerHTML ?? null;
      panels.push({
        name,
        label: (li.querySelector('strong')?.textContent.trim() ?? name).slice(0, 256),
        count: li.querySelector('.count')?.textContent.trim().slice(0, 64) ?? null,
        level: level === 'error' ? 'red' : level === 'warning' ? 'yellow' : 'none',
        disabled: label?.classList.contains('disabled') ?? false,
        icon: icon && icon.length <= 32768 ? icon : null,
      });
    }
    // The parent is the extension's panel page; it checks event.source.
    window.parent.postMessage(
      {
        source: 'symfony-devtools-profiler',
        type: 'location',
        token,
        panel,
        panels: panels.length > 0 ? panels : null,
      },
      parent ?? new URL(root).origin,
    );
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', report, { once: true });
  } else {
    report();
  }
})();
