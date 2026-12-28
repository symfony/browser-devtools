import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist/chrome');

export const APP = `http://127.0.0.1:${process.env.E2E_PORT ?? 18080}`;

// Launches Chromium with the unpacked Chrome package. The returned page is an
// extension page: a worker cannot message itself, so messages go through it.
export async function launchWithExtension() {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  const extension = await context.newPage();
  await extension.goto(new URL('/blank.html', worker.url()).href);
  // The worker target appears before its message listeners are ready.
  await extension.waitForFunction(async () => {
    try {
      return (await chrome.runtime.sendMessage({ type: 'history:list' }))?.ok === true;
    } catch {
      return false;
    }
  });
  const send = async (type, payload = {}) => {
    const response = await extension.evaluate(
      ([t, p]) => chrome.runtime.sendMessage({ type: t, ...p }),
      [type, payload],
    );
    if (!response?.ok) {
      throw new Error(`${type}: ${response?.error}`);
    }
    return response.result;
  };
  return { context, worker, send };
}

export function readHistory(send, origin = APP) {
  return send('history:list', { origin });
}

export async function tabIdOf(worker, page) {
  const [tab] = await worker.evaluate((url) => chrome.tabs.query({ url }), page.url());
  return tab.id;
}

// Opens the panel page with the DevTools API it expects, for the given tab.
// `prepare` runs on the page before the panel loads (clock, init scripts).
// globalThis.navigated(url) plays a navigation of the inspected tab.
export async function openPanel(context, worker, tabId, prepare = async () => {}) {
  const panel = await context.newPage();
  await prepare(panel);
  await panel.addInitScript((tabId) => {
    const listeners = [];
    globalThis.navigated = (url) => {
      for (const listener of listeners) {
        listener(url);
      }
    };
    const devtools = {
      inspectedWindow: { tabId },
      network: { onNavigated: { addListener: (fn) => listeners.push(fn) } },
    };
    for (const namespace of [globalThis.browser, globalThis.chrome]) {
      if (namespace) {
        Object.defineProperty(namespace, 'devtools', { configurable: true, value: devtools });
      }
    }
  }, tabId);
  await panel.goto(new URL('/devtools/panel.html', worker.url()).href);
  return panel;
}

export function row(panel, token) {
  return panel.locator(`#entries .entry[title$="token ${token}"]`);
}
