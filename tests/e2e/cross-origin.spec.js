import { expect, test } from '@playwright/test';
import { APP, launchWithExtension, readHistory, tabIdOf } from './extension.js';

// The demo page calls the demo on its other address: 127.0.0.1 and localhost
// are two origins served by the same application.
const OTHER = APP.replace('127.0.0.1', 'localhost');

let context;
let worker;
let send;
let page;
let tabId;

test.beforeAll(async () => {
  ({ context, worker, send } = await launchWithExtension());
  page = await context.newPage();
  await page.goto(`${APP}/`, { waitUntil: 'networkidle' });
  tabId = await tabIdOf(worker, page);
});

test.afterAll(async () => {
  await context?.close();
});

test.beforeEach(async () => {
  await send('history:clear', { origin: OTHER });
});

async function click(name) {
  await page.locator('#result').evaluate((output) => {
    output.textContent = '';
  });
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.locator('#result')).toContainText(/: \d{3}|failed/);
  return page.locator('#result').textContent();
}

const recorded = async () =>
  (await readHistory(send, OTHER)).filter((entry) => entry.tabId === tabId).map((e) => `${e.method} ${e.status}`);

test('records a cross-origin call the server allows', async () => {
  expect(await click('Allowed by CORS')).toContain(': 200');
  await expect.poll(recorded).toEqual(['GET 200']);
});

test('records a cross-origin call the browser blocks', async () => {
  expect(await click('Blocked by CORS')).toContain('failed');
  await expect.poll(recorded).toEqual(['GET 200']);
});

test('records the preflight and the call of an allowed POST', async () => {
  expect(await click('Allowed POST')).toContain(': 200');
  await expect.poll(async () => (await recorded()).sort()).toEqual(['OPTIONS 204', 'POST 200']);
});

test('records the refused preflight of a blocked POST', async () => {
  expect(await click('Blocked POST')).toContain('failed');
  await expect.poll(recorded).toEqual(['OPTIONS 405']);
});
