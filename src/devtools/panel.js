/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { profilerWarning } from '../profiler/availability.js';
import { profileUrl, siteProfilerBase } from '../profiler/client.js';
import { api } from '../shared/browser.js';
import { POLL_INTERVAL_MS } from '../shared/defaults.js';
import { byId } from '../shared/dom.js';
import { pathOf, summaryLine } from '../shared/format.js';
import { levelOf } from '../shared/level.js';
import { EMBED_FRAME_NAME, EVENT, MSG, PANEL, panelPortName } from '../shared/messages.js';
import { send } from '../shared/messaging.js';
import { profileId } from '../shared/profile-id.js';
import { summarizeEntry } from '../shared/summary.js';
import { isOrigin, isPanelName, isToken, validPanels } from '../shared/validation.js';
import { DEFAULT_PANELS, drawRail } from './profile-rail.js';
import { createRequestRows } from './request-rows.js';
import { matchesQuery } from './requests-filter.js';
import { installResize } from './resize.js';

const tabId = api.devtools.inspectedWindow.tabId;
/** @type {chrome.runtime.Port|null} */
let port = null;

/** @typedef {import('../shared/model.js').ProfileEntry} ProfileEntry */
/** @typedef {import('../shared/model.js').Site} Site */
/**
 * A port event from the worker (background/hub.js). EVENT values are plain
 * strings, so `type` cannot discriminate a union: each branch casts the field
 * its event carries.
 * @typedef {object} StreamMessage
 * @property {string} type  One of EVENT.
 * @property {ProfileEntry[]} [entries]  EVENT.HISTORY: the watched site's history.
 * @property {ProfileEntry} [entry]  EVENT.ENTRY: a new or updated entry.
 * @property {string[]} [ids]  EVENT.REMOVED: the entries the history dropped.
 * @property {Site[]} [sites]  EVENT.SITES: every site's settings.
 */
/**
 * @type {{
 *   entries: Map<string, ProfileEntry>,
 *   sites: Map<string, import('../shared/model.js').Site>,
 *   menus: Map<string, import('../shared/model.js').ProfilerPanel[]>,
 *   selected: string|null,
 *   panel: string,
 *   origin: string|null,
 *   query: string,
 * }}
 */
const state = {
  entries: new Map(),
  sites: new Map(),
  menus: new Map(),
  selected: null,
  panel: 'request',
  origin: null,
  query: '',
};

const el = {
  split: byId('split'),
  divider: byId('divider'),
  query: /** @type {HTMLInputElement} */ (byId('query')),
  entries: byId('entries'),
  empty: byId('empty'),
  head: byId('head'),
  headStatus: byId('head-status'),
  headMethod: byId('head-method'),
  headUrl: byId('head-url'),
  headFigures: byId('head-figures'),
  headToken: byId('head-token'),
  openTab: /** @type {HTMLAnchorElement} */ (byId('open-tab')),
  rail: byId('rail'),
  frame: /** @type {HTMLIFrameElement} */ (byId('frame')),
  hint: byId('hint'),
  frameWarning: byId('frame-warning'),
  frameReason: byId('frame-reason'),
  frameOpen: /** @type {HTMLAnchorElement} */ (byId('frame-open')),
};

const rows = createRequestRows(el.entries);

// Failures are shown in the panel: a console is not where users look.
const errorBox = byId('error');

/**
 * @param {string} message
 * @param {unknown} error  Whatever the failed call rejected with, only logged.
 */
function fail(message, error) {
  console.error(message, error);
  errorBox.textContent = `${message}. Try again, or close and reopen DevTools.`;
  errorBox.hidden = false;
}

function recover() {
  errorBox.hidden = true;
}

/** @param {string} id */
function openProfile(id) {
  select(id).then(recover, (error) => fail('Opening the profile failed', error));
}

function selectedEntry() {
  return state.selected ? state.entries.get(state.selected) : undefined;
}

// Entries of the inspected site arrive in bursts when a page fires many
// requests: the list is drawn again once per frame.
let renderScheduled = false;

function scheduleRender() {
  if (renderScheduled) {
    return;
  }
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    renderList();
  });
}

/** @param {StreamMessage} message */
function onBackgroundMessage(message) {
  // The worker applies the history limits and streams what they remove.
  if (message.type === EVENT.HISTORY) {
    state.entries = new Map(/** @type {ProfileEntry[]} */ (message.entries).map((entry) => [entry.id, entry]));
  }
  if (message.type === EVENT.ENTRY) {
    const entry = /** @type {ProfileEntry} */ (message.entry);
    state.entries.set(entry.id, entry);
    if (state.selected === entry.id) {
      renderHead(/** @type {ProfileEntry} */ (message.entry));
      renderRail();
    }
  }
  if (message.type === EVENT.REMOVED) {
    for (const id of /** @type {string[]} */ (message.ids)) {
      state.entries.delete(id);
    }
  }
  if (state.selected && !state.entries.has(state.selected)) {
    clearSelection();
  }
  const retainedOrigins = new Set([...state.entries.values()].map((entry) => entry.origin));
  for (const origin of state.menus.keys()) {
    if (!retainedOrigins.has(origin)) {
      state.menus.delete(origin);
    }
  }
  if (message.type === EVENT.SITES) {
    state.sites = new Map(/** @type {Site[]} */ (message.sites).map((s) => [s.origin, s]));
  }
  // Site settings and another site's requests do not change the list.
  if (
    message.type === EVENT.HISTORY ||
    message.type === EVENT.REMOVED ||
    (message.type === EVENT.ENTRY && /** @type {ProfileEntry} */ (message.entry).origin === state.origin)
  ) {
    scheduleRender();
  }
}

function connectStream() {
  if (port) {
    return;
  }
  const connection = api.runtime.connect({ name: panelPortName(tabId) });
  port = connection;
  connection.onMessage.addListener(onBackgroundMessage);
  connection.onDisconnect.addListener(() => {
    if (port === connection) {
      port = null;
    }
  });
  watch();
}

// The worker streams the history of the site the tab shows, no other.
function watch() {
  try {
    port?.postMessage({ type: PANEL.WATCH, origin: state.origin });
  } catch {
    // A port the worker dropped: the next poll tick connects again.
    port = null;
  }
}
connectStream();

// Safari exposes the custom panel API but may omit the Chromium network API.
// Panel startup must still render its shell when navigation events are absent.
let navigated = false;
api.devtools.network?.onNavigated?.addListener((url) => {
  navigated = true;
  setOrigin(URL.parse(url)?.origin ?? null);
});

// Safari gives its Inspector tab id -1, and calling inspectedWindow.eval
// there crashes Web Inspector: the background resolves the origin instead.
// A worker that just started answers late: a navigation seen meanwhile is newer.
send(MSG.TAB_ORIGIN, { tabId })
  .then((origin) => {
    if (!navigated) {
      setOrigin(origin);
    }
  })
  .catch((error) => {
    fail('Finding the inspected site failed', error);
    if (!navigated) {
      setOrigin(null);
    }
  });

// The value comes from the worker or from the navigated URL: isOrigin vets it.
/** @param {unknown} value */
function setOrigin(value) {
  // A tab without a website (file:, about:) shows no request: "null" is not a site.
  const origin = isOrigin(value) ? value : null;
  if (state.origin === origin) {
    return;
  }
  state.origin = origin;
  if (state.selected && state.entries.get(state.selected)?.origin !== origin) {
    clearSelection();
  }
  /** @type {HTMLButtonElement} */ (byId('clear')).disabled = !origin;
  watch();
  // Like a poll tick: the worker reports its own polling failures.
  if (origin) {
    send(MSG.POLL_SITE, { origin }).catch(() => {});
  }
  renderList();
}

// The panel owns the fast cadence of sites that poll: each request wakes a
// suspended MV3 worker, so other sites send none. A tick that cannot reach the
// worker is retried by the next one; the worker reports its own polling failures.
const pollTimer = setInterval(() => {
  // Each tick also reconnects the history stream if the worker dropped it.
  connectStream();
  if (state.origin && state.sites.get(state.origin)?.poll?.enabled) {
    send(MSG.POLL_SITE, { origin: state.origin }).catch(() => {});
  }
}, POLL_INTERVAL_MS);
window.addEventListener('pagehide', () => clearInterval(pollTimer), { once: true });

// The embedded profiler reports its location and menu to its parent.

// The profile the frame shows. Its src attribute keeps the first URL loaded:
// links inside the profiler navigate the frame without changing it.
/** @type {string|null} */
let frameUrl = null;

window.addEventListener('message', (event) => {
  if (
    event.source !== el.frame.contentWindow ||
    event.origin !== URL.parse(el.frame.src)?.origin ||
    event.data?.source !== EMBED_FRAME_NAME ||
    event.data.type !== 'location'
  ) {
    return;
  }
  const { token, panel, panels } = event.data;
  const selected = selectedEntry();
  // Navigation inside the embedded profiler stays on the selected request's origin.
  const id = selected && isToken(token) ? profileId(selected.origin, token) : null;
  let entry = id ? state.entries.get(id) : undefined;
  if (!id || !entry || !isPanelName(panel)) {
    return;
  }
  // An unexpected menu is ignored; the navigation itself is still followed.
  // Entries are replaced, never changed: the list redraws a row by identity.
  if (panels !== null && validPanels(panels)) {
    entry = { ...entry, panels };
    state.entries.set(id, entry);
    send(MSG.HISTORY_PATCH, { token, origin: entry.origin, fields: { panels } }).catch((error) =>
      console.warn('Saving the profiler menu failed', error),
    );
  }
  state.panel = panel;
  if (id !== state.selected) {
    state.selected = id;
    renderHead(entry);
    renderList();
    showSummary(id, entry).catch((error) => console.warn('Summarizing the profile failed', error));
  }
  el.openTab.href = profileUrl(siteProfilerBase(state.sites.get(entry.origin), entry.origin), token, panel);
  frameUrl = el.openTab.href;
  renderRail();
});

// Requests list: one row per request, newest first, filtered by the query.
// Redirects are requests too and keep their own row.

function visibleEntries() {
  return [...state.entries.values()]
    .filter((e) => e.origin === state.origin)
    .filter((e) => matchesQuery(e, state.query))
    .sort((a, b) => b.startedAt - a.startedAt);
}

// The first time the panel lists a site's requests, it opens the newest one
// rather than an empty profile pane.
/** @type {string|null} */
let openedNewestOf = null;

function renderList() {
  const visible = visibleEntries();
  if (!state.selected && !state.query && visible.length > 0 && state.origin && openedNewestOf !== state.origin) {
    openedNewestOf = state.origin;
    // select() sets the selection at once, then renders the list itself.
    openProfile(visible[0].id);
    return;
  }
  el.empty.hidden = visible.length > 0;
  el.empty.textContent = !state.origin
    ? 'No website in this tab.'
    : state.query
      ? 'No request matches.'
      : 'No profiled request yet.';
  rows.draw(visible, state.selected);
  if (visible.some((entry) => entry.id === state.selected)) {
    el.entries.setAttribute('aria-activedescendant', `entry-${state.selected}`);
  } else {
    el.entries.removeAttribute('aria-activedescendant');
  }
}

/** @param {string} id */
async function select(id) {
  const entry = state.entries.get(id);
  if (!entry) {
    return;
  }
  state.selected = id;
  renderList();
  renderHead(entry);
  renderRail();
  showFrame(entry);
  await showSummary(id, entry);
}

// Figures come from the profile's toolbar fragment, parsed the first time the
// profile shows. The profile may no longer be selected, or listed, by then.
/**
 * @param {string} id
 * @param {ProfileEntry} entry
 */
async function showSummary(id, entry) {
  const enriched = await summarizeEntry(entry);
  if (enriched && state.selected === id && state.entries.has(id)) {
    state.entries.set(id, enriched);
    renderHead(enriched);
    renderList();
  }
}

function clearSelection() {
  state.selected = null;
  resetFrameWarning();
  el.frame.removeAttribute('src');
  frameUrl = null;
  el.openTab.removeAttribute('href');
  el.head.hidden = true;
  el.hint.hidden = false;
  renderRail();
}

function resetFrameWarning() {
  el.frameWarning.hidden = true;
  el.frame.hidden = false;
  el.frameOpen.removeAttribute('href');
}

// Check the actual collector response. This also covers older profiles and
// background requests, without another fetch or a timeout on slow collectors.
api.webRequest?.onHeadersReceived?.addListener(
  (details) => {
    if (
      !state.selected ||
      details.url !== el.frame.src ||
      details.statusCode < 200 ||
      (details.statusCode >= 300 && details.statusCode < 400)
    ) {
      return undefined;
    }
    const headers = new Headers();
    for (const { name, value } of details.responseHeaders ?? []) {
      if (value && /^(x-frame-options|content-security-policy)$/i.test(name)) {
        headers.append(name, value);
      }
    }
    const reason = profilerWarning({ headers, status: details.statusCode, ok: details.statusCode < 400 });
    if (!reason) {
      return undefined;
    }
    el.frameReason.textContent = reason;
    el.frameOpen.href = el.frame.src;
    el.frameWarning.hidden = false;
    el.frame.hidden = true;
    return undefined;
  },
  { urls: ['*://*/*_profiler/*'], types: ['sub_frame'] },
  ['responseHeaders'],
);

byId('frame-retry').addEventListener('click', () => {
  resetFrameWarning();
  el.frame.src = el.openTab.href;
  frameUrl = el.openTab.href;
});

/** @param {ProfileEntry} entry */
function showFrame(entry) {
  const base = siteProfilerBase(state.sites.get(entry.origin), entry.origin);
  const url = profileUrl(base, entry.token, state.panel);
  if (frameUrl !== url) {
    resetFrameWarning();
    el.frame.src = url;
    frameUrl = url;
  }
  el.openTab.href = url;
}

/** @param {ProfileEntry} entry */
function renderHead(entry) {
  el.hint.hidden = true;
  el.head.hidden = false;
  el.headStatus.textContent = String(entry.status ?? '');
  el.headStatus.className = `status level-${levelOf(entry)}`;
  el.headMethod.textContent = entry.method ?? '';
  el.headUrl.textContent = pathOf(entry.url) || entry.url;
  el.headUrl.title = entry.url;
  el.headToken.textContent = entry.token;
  const s = entry.summary;
  el.headFigures.textContent = s ? summaryLine(s) : entry.headersMs != null ? `${entry.headersMs}ms to headers` : '';
}

function renderRail() {
  const entry = selectedEntry();
  if (!entry) {
    el.rail.replaceChildren();
    return;
  }
  if (entry.panels) {
    state.menus.set(
      entry.origin,
      entry.panels.map((item) => ({ ...item, count: null, level: 'none', disabled: false })),
    );
  }
  drawRail(el.rail, entry.panels ?? state.menus.get(entry.origin) ?? DEFAULT_PANELS, state.panel);
}

el.rail.addEventListener('click', (event) => {
  const button = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target).closest('.rail-item'));
  const entry = selectedEntry();
  if (!button || !entry) {
    return;
  }
  state.panel = button.dataset.panel ?? state.panel;
  renderRail();
  showFrame(entry);
});

installResize(el);

el.query.addEventListener('input', () => {
  state.query = el.query.value.trim();
  scheduleRender();
});

// One listener for every row, drawn or still to come.
el.entries.addEventListener('click', (event) => {
  const row = event.target instanceof Element ? event.target.closest('.entry') : null;
  if (!(row instanceof HTMLElement) || !row.dataset.id) {
    return;
  }
  openProfile(row.dataset.id);
  el.entries.focus({ preventScroll: true });
});

// Keyboard: arrows move through the list from the search field or the list
// itself, Enter from the search field opens the first match.
/** @param {number} delta  Rows to move by, 0 to reopen the selected one. */
function moveSelection(delta) {
  const visible = visibleEntries();
  if (visible.length === 0) {
    return;
  }
  const index = visible.findIndex((e) => e.id === state.selected);
  const next = visible[Math.min(visible.length - 1, Math.max(0, index + delta))] ?? visible[0];
  openProfile(next.id);
  el.entries.querySelector('.entry.selected')?.scrollIntoView({ block: 'nearest' });
}

for (const target of [el.query, el.entries]) {
  target.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveSelection(event.key === 'ArrowDown' ? 1 : -1);
      el.entries.focus({ preventScroll: true });
    }
    if (event.key === 'Enter' && target === el.query) {
      event.preventDefault();
      moveSelection(state.selected ? 0 : 1);
      el.entries.focus({ preventScroll: true });
    }
    if (event.key === 'Escape' && target === el.query) {
      el.query.value = '';
      state.query = '';
      renderList();
    }
  });
}

byId('clear').addEventListener('click', async () => {
  const { origin } = state;
  if (!origin) {
    return;
  }
  try {
    await send(MSG.HISTORY_CLEAR, { origin });
  } catch (error) {
    fail('Clearing the history failed', error);
    return;
  }
  recover();
  state.entries = new Map([...state.entries].filter(([, e]) => e.origin !== origin));
  clearSelection();
  renderList();
});
