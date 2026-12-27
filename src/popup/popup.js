/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { latestUrl, profileUrl, siteProfilerBase, trustedLink } from '../profiler/client.js';
import { parseException } from '../profiler/parsers/exception.js';
import { api, isFirefox, isSafari } from '../shared/browser.js';
import { sitePattern } from '../shared/defaults.js';
import { byId } from '../shared/dom.js';
import { pathOf } from '../shared/format.js';
import { parseHtml } from '../shared/html.js';
import { levelOf } from '../shared/level.js';
import { MSG } from '../shared/messages.js';
import { send } from '../shared/messaging.js';
import { summarizeEntry } from '../shared/summary.js';

// Sub-requests shown under the page; the DevTools panel has the whole list.
const REQUEST_LINES = 10;
/** @typedef {import('../shared/model.js').ProfileEntry} ProfileEntry */
/** @typedef {import('../shared/model.js').Site} Site */
/**
 * A figure of the page's profile, linked to the profiler panel that details it.
 * @typedef {{ value: number|null, unit: string, label: string, panel: string, level?: string }} Figure
 */
/**
 * A file of the page's profile, linked to the editor or the profiler.
 * @typedef {{ label: string, name: string, title: string, href: string }} Metadata
 */

/** @param {string} id */
function anchor(id) {
  return /** @type {HTMLAnchorElement} */ (byId(id));
}
const sections = ['no-site', 'failed', 'not-watched', 'not-profiled', 'page', 'requests'].map((id) => byId(id));

// Set by load() before anything reads them: a tab without a site stops there.
/** @type {chrome.tabs.Tab} */
let tab;
/** @type {string|null} */
let origin = null;
/** @type {Site|null} */
let site = null;

// Controls work as soon as the popup opens; loading the tab's state, which can
// wait on the profiler, runs after them.
bindControls();
load().catch((error) => {
  console.error('Loading the popup failed', error);
  show('failed');
});

async function load() {
  [tab] = await api.tabs.query({ active: true, currentWindow: true });
  origin = URL.parse(tab?.url ?? '')?.origin ?? null;
  if (!origin?.startsWith('http')) {
    show('no-site');
    return;
  }
  await refresh();
}

async function refresh() {
  if (!origin) {
    return;
  }
  site = /** @type {Site|null} */ (await send(MSG.SITE_GET, { origin }));
  // Safari asks for each site, and the user can take access back in the
  // browser's settings, which leave the site's settings as they were.
  const granted = Boolean(site) && (await api.permissions.contains({ origins: [sitePattern(origin)] }));
  byId('toolbar').hidden = !site?.enabled || !granted;
  if (!site?.enabled || !granted) {
    // An unknown site, a site without access, or a site turned off in the
    // settings, which is turned back on the same way.
    const host = new URL(origin).hostname;
    byId('local-only').hidden = Boolean(site);
    byId('no-access').hidden = !site || granted;
    byId('turned-off').hidden = !site || !granted;
    byId('watch').textContent = site && granted ? `Turn on for ${host}` : `Allow ${host}`;
    show('not-watched');
    return;
  }
  byId('toolbar').setAttribute('aria-checked', String(site.hideToolbar));

  const entries = /** @type {ProfileEntry[]} */ (await send(MSG.HISTORY_LIST, { origin, tabId: tab.id, limit: 100 }));
  // The document in the address bar: going back can show one from the page
  // cache, seen before the last one. A restored tab or a page loaded before
  // the extension has none. Newest first, like the entries.
  const pages = entries.filter((e) => e.type === 'main_frame');
  const index = pages.findIndex((e) => sameDocument(e.url, tab.url));
  let page = pages[index];
  // Its requests end where the next page of the tab starts.
  const until = pages[index - 1]?.startedAt ?? Number.POSITIVE_INFINITY;

  if (!page) {
    anchor('latest').href = latestUrl(siteProfilerBase(site, origin));
    show('not-profiled');
    showInspectorHint();
    return;
  }

  show('page', 'requests');
  showInspectorHint();
  renderPage(page);
  const since = page.startedAt;
  renderRequests(entries.filter((e) => e.type !== 'main_frame' && e.startedAt >= since && e.startedAt < until));

  if (!page.summary) {
    page = await summarizeEntry(page).catch(() => /** @type {ProfileEntry} */ (page));
    renderPage(page);
  }
  if ((page.status ?? 0) >= 400 && !page.exception) {
    renderPage(await describeException(page));
  }
}

// An extension cannot open the developer tools: the popup says where its
// panel is, until the panel of this tab is open.
async function showInspectorHint() {
  const open = await send(MSG.PANEL_OPEN, { tabId: tab.id }).catch(() => true);
  if (open) {
    return;
  }
  const safari = isSafari();
  const firefox = isFirefox();
  byId('inspector-name').textContent = safari ? 'the Web Inspector' : firefox ? 'the developer tools' : 'DevTools';
  if (/^Mac/.test(navigator.platform)) {
    byId('inspector-keys').textContent = '⌥⌘I';
  }
  byId('inspector-safari').hidden = !safari;
  byId('inspector').hidden = false;
}

// The toolbar fragment has no exception block; the panel does. One fetch,
// on error pages only, cached with the entry.
/**
 * @param {ProfileEntry} entry
 * @returns {Promise<ProfileEntry>}
 */
async function describeException(entry) {
  try {
    const html = await send(MSG.EXCEPTION_HTML, { token: entry.token, origin: entry.origin });
    const exception = parseException(parseHtml(html));
    if (!exception) {
      return entry;
    }
    return (
      /** @type {ProfileEntry|null} */ (
        await send(MSG.HISTORY_PATCH, { token: entry.token, origin: entry.origin, fields: { exception } })
      ) ?? entry
    );
  } catch (error) {
    // The request row still shows; only the exception is missing.
    console.warn('Reading the exception failed', error);
    return entry;
  }
}

/** @param {ProfileEntry} entry */
function renderPage(entry) {
  anchor('profile-link').href = linkOf(entry);
  byId('profile-link').title = `Open current page profile (${entry.token})`;
  byId('profile-link').hidden = false;
  const cells = rowCells(entry);
  const url = URL.parse(entry.url);
  cells[2].textContent = url ? url.host + url.pathname + url.search : entry.url;
  /** @type {HTMLElement} */ (cells[2]).title = entry.url;
  byId('page-row').replaceChildren(...cells);
  anchor('page-row').href = linkOf(entry);
  byId('page-row').title = 'Open Profiler page';

  const exception = anchor('exception');
  exception.hidden = !entry.exception;
  if (entry.exception) {
    const cls = document.createElement('span');
    cls.className = 'class';
    cls.textContent = entry.exception.shortClass ?? '';
    cls.title = entry.exception.class ?? '';
    exception.replaceChildren(cls, entry.exception.message);
    exception.href = linkOf(entry, 'exception');
  }

  const figures = figuresOf(entry);
  const metadata = metadataOf(entry);
  byId('figures').replaceChildren(...figures.map((figure) => figureElement(entry, figure)));
  byId('metadata').replaceChildren(...metadata.flatMap(metadataElements));
  byId('details').hidden = !entry.exception && figures.length === 0 && metadata.length === 0;
}

/**
 * @param {ProfileEntry} entry
 * @returns {Figure[]}
 */
function figuresOf(entry) {
  const s = entry.summary;
  if (!s) {
    return [];
  }
  return [
    { value: s.memoryMiB, unit: 'MiB', label: 'memory', panel: 'time' },
    { value: s.queryCount, unit: '', label: s.queryCount === 1 ? 'query' : 'queries', panel: 'db' },
    s.logErrors
      ? {
          value: s.logErrors,
          unit: '',
          label: s.logErrors === 1 ? 'log error' : 'log errors',
          panel: 'logger',
          level: 'red',
        }
      : {
          value: (s.deprecations ?? 0) > 0 ? s.deprecations : null,
          unit: '',
          label: s.deprecations === 1 ? 'deprecation' : 'deprecations',
          panel: 'logger',
          level: s.deprecations ? 'yellow' : 'none',
        },
  ].filter((f) => f.value != null);
}

/**
 * @param {ProfileEntry} entry
 * @param {Figure} figure
 */
function figureElement(entry, figure) {
  const a = document.createElement('a');
  a.className = `figure level-${figure.level ?? 'none'}`;
  a.href = linkOf(entry, figure.panel);
  a.target = '_blank';
  a.rel = 'noopener';
  const value = document.createElement('span');
  value.className = 'value';
  value.append(String(figure.value));
  if (figure.unit) {
    const unit = document.createElement('span');
    unit.className = 'unit';
    unit.textContent = figure.unit;
    value.append(unit);
  }
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = figure.label;
  a.append(value, label);
  return a;
}

const EDITOR_HINT = 'Set SYMFONY_IDE to open it in your editor.';

// Metadata values open the editor through the link Symfony rendered, or the
// corresponding profiler panel.
/**
 * @param {ProfileEntry} entry
 * @returns {Metadata[]}
 */
function metadataOf(entry) {
  const s = entry.summary;
  if (!s) {
    return [];
  }
  /** @type {Metadata[]} */
  const files = [];
  if (s.route) {
    files.push({ label: 'Route', name: s.route, title: s.route, href: linkOf(entry, 'request') });
  }
  if (s.controller) {
    // split() returns at least one part.
    const name = /** @type {string} */ (s.controller.split('\\').at(-1)).replace(/Controller(?=::|$)/, '');
    files.push({
      label: 'Controller',
      name,
      title: s.controllerLink || !s.editorUnset ? s.controller : `${s.controller}\n${EDITOR_HINT}`,
      href: s.controllerLink ?? linkOf(entry, 'request'),
    });
  }
  if (s.template) {
    files.push({
      label: 'Template',
      name: s.template.name,
      title: s.template.link || !s.editorUnset ? s.template.name : `${s.template.name}\n${EDITOR_HINT}`,
      href: s.template.link ?? linkOf(entry, 'twig'),
    });
  }
  return files;
}

/** @param {Metadata} metadata */
function metadataElements({ label, name, title, href }) {
  const key = document.createElement('dt');
  key.textContent = label;
  const value = document.createElement('dd');
  const a = document.createElement('a');
  a.href = href;
  a.title = title;
  if (href.startsWith('http')) {
    a.target = '_blank';
    a.rel = 'noopener';
  } else {
    // A custom scheme opens through the tab, which hands it to the OS.
    a.addEventListener('click', (event) => {
      event.preventDefault();
      api.tabs.update(tab.id, { url: href });
    });
  }
  a.textContent = name;
  value.append(a);
  return [key, value];
}

/** @param {ProfileEntry[]} entries */
function renderRequests(entries) {
  byId('requests').hidden = entries.length === 0;
  byId('requests-list').replaceChildren(
    ...entries.slice(0, REQUEST_LINES).map((entry) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.className = 'row';
      a.href = linkOf(entry);
      a.target = '_blank';
      a.rel = 'noopener';
      a.title = 'Open Profiler page';
      a.append(...rowCells(entry));
      li.append(a);
      return li;
    }),
  );
}

/** @param {ProfileEntry} entry */
function rowCells(entry) {
  const dot = document.createElement('span');
  dot.className = `dot level-${levelOf(entry)}`;
  const method = document.createElement('span');
  method.className = 'method';
  method.textContent = entry.method ?? '';
  const path = document.createElement('span');
  path.className = 'path';
  path.textContent = pathOf(entry.url);
  path.title = path.textContent;
  const status = document.createElement('span');
  status.className = `status level-${levelOf(entry)}`;
  // Success is already indicated by the dot; keep other HTTP codes explicit.
  const code = entry.status ?? 0;
  status.textContent = code >= 200 && code < 300 ? '' : String(entry.status ?? '');
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', entry.status ? `HTTP ${entry.status}` : 'Status unknown');
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('class', 'request-profile-icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', 'M14 3h7v7M21 3 10 14M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5');
  icon.append(shape);
  return [dot, method, path, status, icon];
}

/** @param {...string} ids  The sections to show, all others hidden. */
function show(...ids) {
  byId('inspector').hidden = true;
  for (const section of sections) {
    section.hidden = !ids.includes(section.id);
  }
}

/**
 * @param {string|undefined} a
 * @param {string|undefined} b
 */
function sameDocument(a, b) {
  /** @param {string|undefined} url */
  const strip = (url) => url?.split('#')[0] ?? '';
  return strip(a) === strip(b);
}

/**
 * @param {import('../shared/model.js').ProfileEntry} entry
 * @param {string|null} [panel]
 */
function linkOf(entry, panel = null) {
  const url = new URL(
    trustedLink(entry.link, entry.origin) ?? profileUrl(siteProfilerBase(site, entry.origin), entry.token),
  );
  if (panel) {
    url.searchParams.set('panel', panel);
  }
  return url.href;
}

function bindControls() {
  byId('watch').addEventListener('click', async () => {
    // The button shows only once load() found an http(s) origin.
    if (!origin) {
      return;
    }
    try {
      const granted = await api.permissions.request({ origins: [sitePattern(origin)] });
      if (!granted) {
        return;
      }
      await send(MSG.SITES_UPSERT, { origin, patch: { enabled: true } });
      await refresh();
    } catch (error) {
      console.error('Watching the site failed', error);
      show('failed');
    }
  });

  // Showing the toolbar means letting the page load it, so the tab reloads;
  // the choice sticks for the site.
  byId('toolbar').addEventListener('click', async () => {
    // Shown for an enabled site only.
    if (!site) {
      return;
    }
    const hideToolbar = !site.hideToolbar;
    try {
      await send(MSG.SITES_UPSERT, { origin, patch: { hideToolbar } });
      byId('toolbar').setAttribute('aria-checked', String(hideToolbar));
      await api.tabs.reload(tab.id);
      window.close();
    } catch (error) {
      console.error('Saving toolbar settings failed', error);
      show('failed');
    }
  });

  byId('options').addEventListener('click', () => api.runtime.openOptionsPage());

  byId('about-version').textContent = api.runtime.getManifest().version ?? '';
  byId('about').addEventListener('click', () => /** @type {HTMLDialogElement} */ (byId('about-dialog')).showModal());
}
