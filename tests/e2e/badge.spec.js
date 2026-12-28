import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { launchWithExtension, tabIdOf } from './extension.js';

// A bare server answers /cc… with a debug token, /cc5… with a 500, and any
// other path without one, as a page Symfony did not serve.
test('counts the profiled requests of the page in the badge', async () => {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url.startsWith('/cc')) {
      response.setHeader('X-Debug-Token', request.url.slice(1));
      if (request.url.startsWith('/cc5')) {
        response.statusCode = 500;
      }
    }
    response.end('<!doctype html><title>Badge test</title>');
  });
  const { context, worker } = await launchWithExtension();
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const page = await context.newPage();
    await page.goto(`${origin}/cc0001`);
    const tabId = await tabIdOf(worker, page);
    const badge = async () => {
      return worker.evaluate(
        async (tabId) => [
          await chrome.action.getBadgeText({ tabId }),
          (await chrome.action.getBadgeBackgroundColor({ tabId })).join(','),
        ],
        tabId,
      );
    };
    const grey = '82,88,102,255';
    const red = '197,34,31,255';

    await expect.poll(badge).toEqual(['', expect.any(String)]);
    await page.evaluate(() => Promise.all([fetch('/cc0002'), fetch('/cc0003')]));
    await expect.poll(badge).toEqual(['3', grey]);
    await page.evaluate(() => fetch('/cc5004'));
    await expect.poll(badge).toEqual(['4', red]);
    await page.evaluate(() => fetch('/cc0005'));
    await expect.poll(badge).toEqual(['5', grey]);

    await page.goto(`${origin}/cc0006`);
    await expect.poll(badge).toEqual(['', expect.any(String)]);
    await page.evaluate(() => fetch('/cc0007'));
    await expect.poll(badge).toEqual(['2', grey]);

    await page.goto(`${origin}/static`);
    await page.evaluate(() => fetch('/cc0008'));
    await expect.poll(badge).toEqual(['1', grey]);
  } finally {
    await context.close();
    server.close();
  }
});
