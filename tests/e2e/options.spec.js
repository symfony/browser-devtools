import { expect, test } from '@playwright/test';
import { APP, launchWithExtension } from './extension.js';

let context;
let worker;
let send;

test.beforeAll(async () => {
  ({ context, worker, send } = await launchWithExtension());
  // A site is saved by its first profiled response.
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  await expect.poll(async () => (await send('sites:list')).some((site) => site.origin === APP)).toBe(true);
  await page.close();
});

test.afterAll(async () => {
  await context?.close();
});

async function openOptions() {
  const options = await context.newPage();
  await options.goto(new URL('/options/options.html', worker.url()).href);
  const site = options.locator(`.site[data-origin="${APP}"]`);
  await site.locator('summary').click();
  return { options, site };
}

test('saves a nested setting without changing its siblings', async () => {
  const before = await send('site:get', { origin: APP });
  const { options, site } = await openOptions();
  const polling = site.getByRole('switch', { name: /Show requests made by other clients/ });
  await expect(polling).not.toBeChecked();

  await polling.check();
  await expect.poll(async () => (await send('site:get', { origin: APP })).poll.enabled).toBe(true);
  const after = await send('site:get', { origin: APP });
  expect(after.poll).toEqual({ ...before.poll, enabled: true });
  expect(after.alerts).toEqual(before.alerts);

  // The page shows what is stored, not what was clicked.
  await options.reload();
  await options.locator(`.site[data-origin="${APP}"] summary`).click();
  await expect(options.getByRole('switch', { name: /Show requests made by other clients/ })).toBeChecked();
  await options.close();
});

test('shows a change saved elsewhere without a reload', async () => {
  const { options, site } = await openOptions();
  const hiding = site.getByRole('switch', { name: /Hide the Web Debug Toolbar/ });
  const hidden = await hiding.isChecked();

  await send('sites:upsert', { origin: APP, patch: { hideToolbar: !hidden } });
  await expect(hiding).toBeChecked({ checked: !hidden });
  await expect(site.locator('.state')).toHaveText('');

  await send('sites:upsert', { origin: APP, patch: { enabled: false } });
  await expect(site.locator('.state')).toHaveText('Not watched');
  await send('sites:upsert', { origin: APP, patch: { enabled: true, hideToolbar: hidden } });
  await options.close();
});

test('forgets a site and lists it again once it answers', async () => {
  const { options, site } = await openOptions();
  await site.getByRole('button', { name: 'Forget this site' }).click();
  await expect(site).toHaveCount(0);
  expect((await send('sites:list')).some((s) => s.origin === APP)).toBe(false);

  const page = await context.newPage();
  await page.goto(`${APP}/`);
  await expect(options.locator(`.site[data-origin="${APP}"]`)).toHaveCount(1);
  await page.close();
  await options.close();
});
