import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { launchWithExtension, openPanel, row, tabIdOf } from './extension.js';

// A bare server stands in for applications whose profiler cannot be embedded.
test('tells apart a blocked profiler from the request status, per tab', async () => {
  let deny = true;
  const checks = [];
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.setHeader('Cache-Control', 'no-store');
    if (request.url.startsWith('/_profiler/')) {
      if (request.method === 'HEAD') {
        checks.push(request.url);
      }
      if (deny && request.url.startsWith('/_profiler/aa0001')) {
        response.setHeader('X-Frame-Options', 'DENY');
      }
      if (request.url.startsWith('/_profiler/aa0004')) {
        response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
      }
      if (request.url.startsWith('/_profiler/aa0002')) {
        response.statusCode = 404;
      }
    } else if (request.url.startsWith('/aa')) {
      response.setHeader('X-Debug-Token', request.url.slice(1));
      response.setHeader('X-Debug-Token-Link', `http://${request.headers.host}/_profiler${request.url}`);
    }
    response.end('<!doctype html><title>Profiler test</title><main>Profile loaded</main>');
  });
  const { context, worker } = await launchWithExtension();
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const page = await context.newPage();
    // A missing profile may be saved later: the next page asks again.
    await page.goto(`${origin}/aa0002`);
    const tabId = await tabIdOf(worker, page);
    const status = () =>
      worker.evaluate(
        async (tabId) => [await chrome.action.getBadgeText({ tabId }), await chrome.action.getTitle({ tabId })],
        tabId,
      );
    await expect.poll(status).toEqual(['!', expect.stringContaining('HTTP 404')]);

    await page.goto(`${origin}/aa0001`);
    await expect.poll(status).toEqual(['!', expect.stringContaining('X-Frame-Options: DENY')]);
    const panel = await openPanel(context, worker, tabId);
    await row(panel, 'aa0001').click();
    await expect(panel.locator('#frame-warning')).toBeVisible();
    await expect(panel.locator('#frame-reason')).toContainText('X-Frame-Options: DENY');
    await expect(panel.locator('#frame-open')).toHaveAttribute('href', `${origin}/_profiler/aa0001?panel=request`);
    const opened = context.waitForEvent('page');
    await panel.locator('#frame-open').click();
    const standalone = await opened;
    await expect(standalone.locator('main')).toHaveText('Profile loaded');
    await standalone.close();

    // The panel reads the frame's own response: a fixed server shows at once.
    deny = false;
    await panel.locator('#frame-retry').click();
    await expect(panel.locator('#frame-warning')).toBeHidden();
    await expect(panel.frameLocator('#frame').locator('main')).toHaveText('Profile loaded');

    await page.evaluate(() => fetch('/aa0004'));
    await expect.poll(status).toEqual(['!', expect.stringContaining('token aa0004')]);
    await row(panel, 'aa0004').click();
    await expect(panel.locator('#frame-reason')).toContainText("frame-ancestors 'none'");
    await row(panel, 'aa0002').click();
    await expect(panel.locator('#frame-reason')).toContainText('HTTP 404');
    await row(panel, 'aa0001').click();
    await expect(panel.locator('#frame-warning')).toBeHidden();

    // Another tab does not change this tab's state.
    const other = await context.newPage();
    await other.goto(`${origin}/plain`);
    expect((await status())[0]).toBe('!');
    await page.goto(`${origin}/plain`);
    await expect.poll(status).toEqual(['', expect.stringContaining('No debug token')]);

    // A profiler that answered is not asked again for a minute: each check
    // makes the server render a whole profiler page.
    await page.goto(`${origin}/aa0003`);
    await expect.poll(status).toEqual(['!', expect.stringContaining('token aa0003')]);
    await expect.poll(() => checks).toEqual(['aa0002', 'aa0001'].map((token) => `/_profiler/${token}`));
  } finally {
    await context.close();
    server.close();
  }
});
