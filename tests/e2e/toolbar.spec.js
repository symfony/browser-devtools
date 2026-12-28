import { expect, test } from '@playwright/test';
import { APP, launchWithExtension } from './extension.js';

let context;
let send;

test.beforeAll(async () => {
  ({ context, send } = await launchWithExtension());
});

test.afterAll(async () => {
  await context?.close();
});

const configure = (patch) => send('sites:upsert', { origin: APP, patch });

test('leaves the toolbar in the page by default', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  await expect(page.locator('.sf-toolbar')).toBeVisible();
});

test('removes the toolbar quietly once moved to DevTools', async () => {
  await configure({ enabled: true, hideToolbar: true });
  const page = await context.newPage();
  const failures = [];
  const errors = [];
  page.on('requestfailed', (request) => failures.push(request.url()));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));

  const token = (await page.goto(`${APP}/`)).headers()['x-debug-token'];
  await expect(page.locator('#result')).toContainText('/api/items: 200');
  // The network rules answer toolbar requests with an empty response, so
  // nothing fails and nothing is logged even before the content script runs.
  await expect(page.locator('.sf-toolbar')).toHaveCount(0);
  expect(failures.filter((url) => url.includes('/_wdt/'))).toEqual([]);
  expect(errors.filter((text) => text.includes('_wdt'))).toEqual([]);
  // The page's own toolbar request gets the extension's blank page.
  const fragment = await page.evaluate((url) => fetch(url).then((response) => response.text()), `/_wdt/${token}`);
  expect(fragment).not.toContain('sf-toolbar');

  // The extension's own summary fetch is not redirected to the empty response.
  const enriched = await send('enrich', { token, origin: APP });
  expect(enriched.toolbarHtml).toContain('sf-toolbar-block-request');
});

test('hides the redirect from other websites', async () => {
  await configure({ enabled: true, hideToolbar: true });
  const token = (await (await context.newPage()).goto(`${APP}/`)).headers()['x-debug-token'];
  const other = await context.newPage();
  await other.goto(APP.replace('127.0.0.1', 'localhost'));
  const requests = [];
  other.on('request', (request) => requests.push(request.url()));
  await other.evaluate((url) => fetch(url, { mode: 'no-cors' }), `${APP}/_wdt/${token}`);
  expect(requests).toEqual([`${APP}/_wdt/${token}`]);
  // Another website gets the server's toolbar, as without the extension.
  // The redirect does apply to the site's own pages: see the test above.
});

test('serves toolbar stylesheets outside the usual URL', async () => {
  await configure({ enabled: true, hideToolbar: true });
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  const loaded = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = '/_wdt/aa0001/custom.css';
        link.onload = () => resolve(true);
        link.onerror = () => resolve(false);
        document.head.append(link);
      }),
  );
  expect(loaded).toBe(true);
});

test('keeps the toolbar hidden after a hot reload replaces styles and markup', async () => {
  await configure({ enabled: true, hideToolbar: true });
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  await expect(page.locator('style[data-symfony-devtools="hide-toolbar"]')).toHaveCount(1);
  // FrankenPHP's hot reload removes stale styles, then morphs the body.
  await page.evaluate(() => {
    for (const style of document.head.querySelectorAll('style:not([data-frankenphp-hot-reload-preserve])')) {
      style.remove();
    }
    document.body.insertAdjacentHTML('beforeend', '<div class="sf-toolbar">Reloaded toolbar</div>');
  });
  await expect(page.locator('.sf-toolbar')).toHaveCount(1);
  await expect(page.locator('.sf-toolbar')).toBeHidden();
});

test('leaves the toolbar alone on a site that is not watched', async () => {
  await configure({ enabled: false, hideToolbar: true });
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  await expect(page.locator('.sf-toolbar')).toBeVisible();
  await expect(page.locator('style[data-symfony-devtools="hide-toolbar"]')).toHaveCount(0);
});

test('leaves a profiler page alone when a page names its own window like the panel frame', async () => {
  await configure({ enabled: true, hideToolbar: false });
  const page = await context.newPage();
  const token = (await page.goto(`${APP}/`)).headers()['x-debug-token'];
  await page.evaluate(() => {
    window.name = 'symfony-devtools-profiler';
  });
  await page.goto(`${APP}/_profiler/${token}`);
  await expect(page.locator('#sidebar')).toBeVisible();
  await expect(page.locator('style[data-symfony-devtools="embedded"]')).toHaveCount(0);
});
