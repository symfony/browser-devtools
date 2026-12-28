import { expect, test } from '@playwright/test';
import { APP, launchWithExtension, openPanel, tabIdOf } from './extension.js';

let context;
let worker;
let send;

test.beforeAll(async () => {
  ({ context, worker, send } = await launchWithExtension());
});

test.afterAll(async () => {
  await context?.close();
});

// Opens the popup page as if the given tab were the active one.
async function openPopup(page) {
  const tab = await worker.evaluate((url) => chrome.tabs.query({ url }).then(([tab]) => tab), page.url());
  return openPopupFor(tab);
}

async function openPopupFor(tab) {
  const popup = await context.newPage();
  await popup.addInitScript((tab) => {
    chrome.tabs.query = async () => [tab];
  }, tab);
  await popup.goto(new URL('/popup/popup.html', worker.url()).href);
  return popup;
}

test('points to the DevTools panel until it is open on the tab', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`, { waitUntil: 'networkidle' });

  let popup = await openPopup(page);
  await expect(popup.locator('#page-row')).toBeVisible();
  // Links are named by what they show, status included.
  await expect(popup.locator('#page-row')).toHaveAccessibleName(/HTTP 200 GET .*127\.0\.0\.1/);
  await expect(popup.locator('#profile-link')).toHaveAccessibleName('Open profiler');
  await expect(popup.locator('#inspector')).toBeVisible();
  await expect(popup.locator('#inspector')).toContainText('Symfony tab of DevTools');
  await expect(popup.locator('#inspector-safari')).toBeHidden();
  await popup.close();

  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  await expect(panel.locator('#entries .entry').first()).toBeVisible();
  popup = await openPopup(page);
  await expect(popup.locator('#page-row')).toBeVisible();
  await expect(popup.locator('#inspector')).toBeHidden();
});

test('explains why another site must be allowed first', async () => {
  const popup = await openPopupFor({ id: 1, url: 'https://app.example.com/login' });
  await expect(popup.locator('#not-watched')).toContainText('reads local sites only');
  await expect(popup.locator('#watch')).toHaveText('Allow app.example.com');
  await expect(popup.locator('#inspector')).toBeHidden();
});

test('offers to turn a site back on when the settings turned it off', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`, { waitUntil: 'networkidle' });
  await send('sites:upsert', { origin: APP, patch: { enabled: false } });
  try {
    const popup = await openPopup(page);
    await expect(popup.locator('#turned-off')).toBeVisible();
    await expect(popup.locator('#local-only')).toBeHidden();
    await expect(popup.locator('#watch')).toHaveText('Turn on for 127.0.0.1');
    await expect(popup.locator('#toolbar')).toBeHidden();
  } finally {
    await send('sites:upsert', { origin: APP, patch: { enabled: true } });
  }
});

// Safari asks for each site, and any browser lets the user take access back:
// the settings alone do not say the extension may read the site.
test('offers to allow a site again when its access was taken back', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`, { waitUntil: 'networkidle' });
  const tab = await worker.evaluate((url) => chrome.tabs.query({ url }).then(([tab]) => tab), page.url());
  const popup = await context.newPage();
  await popup.addInitScript((tab) => {
    chrome.tabs.query = async () => [tab];
    chrome.permissions.contains = async () => false;
  }, tab);
  await popup.goto(new URL('/popup/popup.html', worker.url()).href);
  await expect(popup.locator('#not-watched')).toBeVisible();
  await expect(popup.locator('#no-access')).toBeVisible();
  await expect(popup.locator('#watch')).toHaveText('Allow 127.0.0.1');
  await expect(popup.locator('#toolbar')).toBeHidden();
});

// Back and forward can show a document from the browser's page cache, with no
// new request: the address bar then shows a page seen before the last one.
test('shows the page in the address bar after going back', async () => {
  const page = await context.newPage();
  const logs = (await page.goto(`${APP}/logs`, { waitUntil: 'networkidle' })).headers()['x-debug-token'];
  // The home page loads its items once shown. Other tests leave tabs on /.
  await page.goto(`${APP}/?after=logs`, { waitUntil: 'networkidle' });
  const tab = await worker.evaluate((url) => chrome.tabs.query({ url }).then(([tab]) => tab), page.url());

  const popup = await openPopupFor({ ...tab, url: `${APP}/logs` });
  await expect(popup.locator('#page-row')).toBeVisible();
  await expect(popup.locator('#profile-link')).toHaveAttribute('href', new RegExp(logs));
  // Requests of the pages after it are not its own.
  await expect(popup.locator('#requests-list')).not.toContainText('/api/items');
});

test('shows the exception of a failed page', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/error`, { waitUntil: 'networkidle' });
  const popup = await openPopup(page);
  await expect(popup.locator('#exception')).toContainText('RuntimeException');
  await expect(popup.locator('#exception')).toContainText('Intentional failure raised by the demo.');
});
