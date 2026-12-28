import { expect, test } from '@playwright/test';
import { APP, launchWithExtension, readHistory } from './extension.js';

let context;
let send;

test.beforeAll(async () => {
  ({ context, send } = await launchWithExtension());
});

test.beforeEach(async () => {
  await send('history:clear', { origin: APP });
});

test.afterAll(async () => {
  await context?.close();
});

test('records a page, its fetch call, a redirect, a missing page and a server error', async () => {
  const page = await context.newPage();
  const tokens = {};
  page.on('response', (response) => {
    const token = response.headers()['x-debug-token'];
    if (token) {
      tokens[new URL(response.url()).pathname] = token;
    }
  });
  await page.goto(`${APP}/`);
  await expect(page.locator('#result')).toContainText('/api/items: 200');
  await page.goto(`${APP}/redirect`);
  await page.goto(`${APP}/missing`);
  await page.goto(`${APP}/error`);

  await expect.poll(async () => (await readHistory(send)).length).toBeGreaterThanOrEqual(6);
  const entries = await readHistory(send);
  const byPath = (pathname) => entries.filter((entry) => new URL(entry.url).pathname === pathname);

  expect(byPath('/api/items')[0]).toMatchObject({ status: 200, method: 'GET', type: 'xmlhttprequest' });
  expect(byPath('/redirect')[0]).toMatchObject({ status: 302 });
  expect(byPath('/missing')[0]).toMatchObject({ status: 404 });
  expect(byPath('/error')[0]).toMatchObject({ status: 500, method: 'GET', type: 'main_frame' });
  expect(byPath('/').map((entry) => entry.status)).toEqual([200, 200]);

  for (const entry of entries) {
    expect(entry).toMatchObject({ origin: APP, source: 'observed' });
    expect(entry.token).toMatch(/^[a-f0-9]{6,}$/);
    expect(entry.link).toContain('/_profiler/');
  }
  for (const [pathname, token] of Object.entries(tokens)) {
    expect(byPath(pathname).map((entry) => entry.token)).toContain(token);
  }
});

test('records a form post and the page it redirects to', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  await page.getByRole('button', { name: 'Post the form' }).click();
  await expect(page.locator('.notice')).toBeVisible();

  await expect
    .poll(async () =>
      (await readHistory(send)).map((entry) => `${entry.method} ${entry.status} ${new URL(entry.url).pathname}`),
    )
    .toEqual(expect.arrayContaining(['POST 303 /form', 'GET 200 /']));
});

test('fetches the toolbar summary of a profile on demand', async () => {
  const page = await context.newPage();
  const response = await page.goto(`${APP}/slow`);
  const token = response.headers()['x-debug-token'];
  await expect.poll(async () => (await readHistory(send)).some((entry) => entry.token === token)).toBe(true);

  const enriched = await send('enrich', { token, origin: APP });
  expect(enriched.toolbarHtml).toContain('sf-toolbar-block');
  // The fragment is kept raw for panels and the popup to parse in a DOM
  // context, and read back with ENRICH: lists leave it out.
  expect((await send('enrich', { token, origin: APP })).toolbarHtml).toBe(enriched.toolbarHtml);
  const listed = (await readHistory(send)).find((entry) => entry.token === token);
  expect(listed.toolbarHtml).toBeNull();
});
