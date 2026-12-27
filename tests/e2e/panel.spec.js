import { expect, test } from '@playwright/test';
import { APP, launchWithExtension, openPanel, readHistory, row, tabIdOf } from './extension.js';

let context;
let worker;
let send;

test.beforeAll(async () => {
  ({ context, worker, send } = await launchWithExtension());
});

test.afterAll(async () => {
  await context?.close();
});

// Each test starts from an empty history: rows from an earlier test would
// change what the panel opens and lists.
test.beforeEach(async () => {
  await send('history:clear');
});

test('opens the newest request of the site when it opens', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`, { waitUntil: 'networkidle' });
  const token = (await page.goto(`${APP}/missing`)).headers()['x-debug-token'];
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  await expect(row(panel, token)).toHaveClass(/selected/);
  await expect(panel.locator('#head-status')).toHaveText('404');
  await expect(panel.locator('#hint')).toBeHidden();
  // The profiler page in the panel frame drops what the panel already shows.
  await expect(panel.frameLocator('#frame').locator('style[data-symfony-devtools="embedded"]')).toHaveCount(1);
  // Hidden while the profiler builds it, then shown with its tab bar.
  await expect(panel.frameLocator('#frame').locator('.tab-navigation').first()).toBeVisible();
  // The filter bar and the profile header line up.
  const [search, head] = await Promise.all([
    panel.locator('.search').boundingBox(),
    panel.locator('#head').boundingBox(),
  ]);
  expect([search.y, search.height]).toEqual([head.y, head.height]);
});

test('shows profiles in two panels and clears both together', async () => {
  const page = await context.newPage();
  const token = (await page.goto(`${APP}/`)).headers()['x-debug-token'];
  await expect.poll(async () => (await readHistory(send)).some((entry) => entry.token === token)).toBe(true);
  const tabId = await tabIdOf(worker, page);

  const panels = [];
  for (let i = 0; i < 2; i += 1) {
    const panel = await openPanel(context, worker, tabId);
    await row(panel, token).click();
    await expect(panel.locator('#head-status')).toHaveText('200');
    await expect(panel.frameLocator('#frame').locator('#collector-content')).toBeVisible();
    panels.push(panel);
  }

  await panels[0].locator('#clear').click();
  for (const panel of panels) {
    await expect(panel.locator('#entries .entry')).toHaveCount(0);
    await expect(panel.locator('#head')).toBeHidden();
    await expect(panel.locator('#hint')).toBeVisible();
    await expect(panel.locator('#frame')).not.toHaveAttribute('src');
  }
});

test('opens the profile of a JSON response and of a server error', async () => {
  const page = await context.newPage();
  const json = (await page.goto(`${APP}/api/items`)).headers()['x-debug-token'];
  const error = (await page.goto(`${APP}/error`)).headers()['x-debug-token'];
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));

  await row(panel, json).click();
  await expect(panel.locator('#head-status')).toHaveText('200');
  await expect(panel.frameLocator('#frame').locator('#collector-content')).toBeVisible();
  await expect(panel.locator('#frame-warning')).toBeHidden();

  await row(panel, error).click();
  await expect(panel.locator('#head-status')).toHaveText('500');
  await expect(panel.frameLocator('#frame').locator('#collector-content')).toContainText('PageController');
});

test('reopens the tab last chosen in the profiler on the next profile', async () => {
  const page = await context.newPage();
  const first = (await page.goto(`${APP}/`)).headers()['x-debug-token'];
  const second = (await page.goto(`${APP}/logs`)).headers()['x-debug-token'];
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  const frame = panel.frameLocator('#frame');
  const active = frame.locator('.tab-navigation').first().locator('.tab-control.active');
  await row(panel, first).click();
  await expect(active).toHaveText('Request');
  await frame.locator('.tab-navigation').first().locator('.tab-control', { hasText: 'Response' }).click();
  await row(panel, second).click();
  await expect(frame.locator('#collector-content')).toContainText('logs');
  await expect(active).toHaveText('Response');
  await expect(active).toHaveCSS('transition-duration', '0s');
});

test('shows the figures of a profile opened from inside the profiler', async () => {
  const page = await context.newPage();
  const first = (await page.goto(`${APP}/`)).headers()['x-debug-token'];
  const second = (await page.goto(`${APP}/logs`)).headers()['x-debug-token'];
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  await row(panel, first).click();
  await expect(panel.frameLocator('#frame').locator('#collector-content')).toBeVisible();

  // The profiler links to other profiles: following one selects its request.
  await panel
    .frameLocator('#frame')
    .locator('body')
    .evaluate((body, token) => {
      body.ownerDocument.location.href = `/_profiler/${token}?panel=request`;
    }, second);
  await expect(panel.locator('#head-token')).toHaveText(second);
  await expect(panel.locator('#head-figures')).toContainText('ms ·');

  // The frame left the first profile: selecting it again loads it back.
  await row(panel, first).click();
  await expect(panel.locator('#head-token')).toHaveText(first);
  await expect.poll(() => panel.frames().some((frame) => frame.url().includes(`/_profiler/${first}`))).toBe(true);
});

// A worker that just started answers late: a navigation seen meanwhile is newer.
test('keeps the site of a navigation seen before the site of its tab', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  const panel = await openPanel(context, worker, await tabIdOf(worker, page), async (panel) => {
    await panel.addInitScript(() => {
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = (message) =>
        message?.type === 'tab:origin'
          ? new Promise((resolve) => setTimeout(() => resolve(send(message)), 500))
          : send(message);
    });
  });
  await panel.evaluate(() => globalThis.navigated('about:blank'));
  await panel.waitForTimeout(800);
  await expect(panel.locator('#clear')).toBeDisabled();
});

test('filters the requests by status class', async () => {
  const page = await context.newPage();
  await send('history:clear', { origin: APP });
  // The home page loads the items once loaded: let that call finish first.
  await page.goto(`${APP}/redirect`, { waitUntil: 'networkidle' });
  await page.goto(`${APP}/missing`);
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  // The redirect lands on the home page, which loads the items.
  await expect(panel.locator('#entries .entry')).toHaveCount(4);

  await panel.locator('#query').fill('3xx');
  await expect(panel.locator('#entries .entry')).toHaveCount(1);
  await panel.locator('#query').fill('404');
  await expect(panel.locator('#entries .entry .url')).toHaveText(['/missing']);
});

test('asks the worker to poll only for sites that poll', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  const tabId = await tabIdOf(worker, page);
  const panel = await openPanel(context, worker, tabId, async (panel) => {
    await panel.clock.install();
    await panel.addInitScript(() => {
      globalThis.polls = 0;
      // Chromium can share one runtime object between both namespaces.
      for (const runtime of new Set([globalThis.browser?.runtime, globalThis.chrome?.runtime].filter(Boolean))) {
        const sendMessage = runtime.sendMessage.bind(runtime);
        runtime.sendMessage = (message, ...rest) => {
          if (message?.type === 'poll:site') {
            globalThis.polls += 1;
          }
          return sendMessage(message, ...rest);
        };
      }
    });
  });
  // One request when the panel learns the inspected site, none while it does not poll.
  await expect.poll(() => panel.evaluate(() => globalThis.polls)).toBe(1);
  await panel.clock.runFor(20_000);
  expect(await panel.evaluate(() => globalThis.polls)).toBe(1);

  try {
    await send('sites:upsert', { origin: APP, patch: { poll: { enabled: true } } });
    await expect
      .poll(async () => {
        await panel.clock.runFor(5_000);
        return panel.evaluate(() => globalThis.polls);
      })
      .toBeGreaterThan(1);
  } finally {
    await send('sites:upsert', { origin: APP, patch: { poll: { enabled: false } } });
  }
});

test('names the filter and shows where the keyboard focus is', async () => {
  const page = await context.newPage();
  await page.goto(`${APP}/`);
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  const filter = panel.getByRole('searchbox', { name: 'Filter requests' });
  const ring = (locator) => locator.evaluate((element) => getComputedStyle(element).boxShadow);

  await panel.keyboard.press('Tab');
  await expect(filter).toBeFocused();
  expect(await ring(panel.locator('.search'))).toContain('inset');
  // Past the clear button, the list, where the panel opened the newest request.
  await expect(panel.locator('#clear')).toBeEnabled();
  const selected = panel.locator('#entries .entry.selected');
  await expect(selected).toHaveCount(1);
  const background = () => selected.evaluate((element) => getComputedStyle(element).backgroundColor);
  const unfocused = await background();
  await panel.keyboard.press('Tab');
  await panel.keyboard.press('Tab');
  await expect(panel.locator('#entries')).toBeFocused();
  expect(await background()).not.toBe(unfocused);
});

test('leaves the list alone when another site records a request', async () => {
  const page = await context.newPage();
  const token = (await page.goto(`${APP}/`, { waitUntil: 'networkidle' })).headers()['x-debug-token'];
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  await expect(row(panel, token)).toBeVisible();
  await panel.evaluate(() => {
    globalThis.renders = 0;
    new MutationObserver(() => {
      globalThis.renders += 1;
    }).observe(document.getElementById('entries'), { childList: true });
  });
  // Count from a quiet list: the page's own requests and updates are all shown.
  let previous = -1;
  await expect
    .poll(async () => {
      const renders = await panel.evaluate(
        () => new Promise((resolve) => setTimeout(() => resolve(globalThis.renders), 300)),
      );
      const quiet = renders === previous;
      previous = renders;
      return quiet;
    })
    .toBe(true);
  await panel.evaluate(() => {
    globalThis.renders = 0;
  });

  // Same server, another origin: localhost is watched by default too.
  const other = APP.replace('127.0.0.1', 'localhost');
  const elsewhere = await context.newPage();
  const otherToken = (await elsewhere.goto(`${other}/`)).headers()['x-debug-token'];
  await expect
    .poll(async () => (await readHistory(send, other)).some((entry) => entry.token === otherToken))
    .toBe(true);
  await panel.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await panel.evaluate(() => globalThis.renders)).toBe(0);

  const next = (await page.goto(`${APP}/api/items`)).headers()['x-debug-token'];
  await expect(row(panel, next)).toBeVisible();
  expect(await panel.evaluate(() => globalThis.renders)).toBeGreaterThan(0);
});

test('lists nothing when the inspected tab shows no website', async () => {
  const page = await context.newPage();
  // Its own URL: other tests leave tabs open on the site's home page.
  const token = (await page.goto(`${APP}/?no-website`)).headers()['x-debug-token'];
  await expect.poll(async () => (await readHistory(send)).some((entry) => entry.token === token)).toBe(true);
  // Without file access, the extension cannot find a file tab by its URL.
  const tabId = await tabIdOf(worker, page);
  await page.goto(new URL(import.meta.url).href);

  const panel = await openPanel(context, worker, tabId);
  await expect(panel.locator('#empty')).toHaveText('No website in this tab.');
  await expect(panel.locator('#entries .entry')).toHaveCount(0);
  await expect(panel.locator('#head')).toBeHidden();
  await expect(panel.locator('#clear')).toBeDisabled();
});

test('keeps the rows it has drawn when requests arrive or the selection moves', async () => {
  const page = await context.newPage();
  const token = (await page.goto(`${APP}/?kept-rows`)).headers()['x-debug-token'];
  await expect.poll(async () => (await readHistory(send)).some((entry) => entry.token === token)).toBe(true);
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  const first = row(panel, token);
  await expect(first).toBeVisible();
  await first.evaluate((node) => {
    node.dataset.kept = 'yes';
  });

  const next = await page.evaluate(async () => (await fetch('/api/items')).headers.get('x-debug-token'));
  await expect(row(panel, next)).toBeVisible();
  await row(panel, next).click();
  await expect(row(panel, next)).toHaveClass(/selected/);
  await expect(first).not.toHaveClass(/selected/);
  await expect(first).toHaveAttribute('data-kept', 'yes');
});

// A console is not where users look: a failed action says so in the panel.
test('says in the panel when clearing the history failed', async () => {
  const page = await context.newPage();
  const token = (await page.goto(`${APP}/?clear-fails`)).headers()['x-debug-token'];
  await expect.poll(async () => (await readHistory(send)).some((entry) => entry.token === token)).toBe(true);
  const panel = await openPanel(context, worker, await tabIdOf(worker, page));
  await expect(row(panel, token)).toBeVisible();
  await panel.evaluate(() => {
    const sendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (message) =>
      message.type === 'history:clear' ? { ok: false, error: 'storage unavailable' } : sendMessage(message);
  });
  await panel.locator('#clear').click();
  await expect(panel.getByRole('alert')).toHaveText(/Clearing the history failed/);
  await expect(row(panel, token)).toBeVisible();
});
