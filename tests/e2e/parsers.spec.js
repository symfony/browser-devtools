import { expect, test } from '@playwright/test';
import { APP, launchWithExtension } from './extension.js';

// The parsers read markup Symfony renders: they run here against the demo's
// real profiler, in an extension page, which has the DOM they need.
let context;
let page;

test.beforeAll(async () => {
  let worker;
  ({ context, worker } = await launchWithExtension());
  page = await context.newPage();
  await page.goto(new URL('/blank.html', worker.url()).href);
});

test.afterAll(async () => {
  await context?.close();
});

const tokenOf = async (path) => {
  const response = await (await context.newPage()).goto(`${APP}${path}`);
  return response.headers()['x-debug-token'];
};

const parse = (module, name, url) =>
  page.evaluate(
    async ([module, name, url]) => {
      const html = await (await fetch(url)).text();
      const { parseHtml } = await import('/shared/html.js');
      return (await import(module))[name](parseHtml(html));
    },
    [module, name, url],
  );

test('summarizes the toolbar of a page', async () => {
  const token = await tokenOf('/');
  const summary = await parse('/profiler/parsers/toolbar.js', 'parseToolbar', `${APP}/_wdt/${token}`);
  expect(summary).toMatchObject({
    route: 'home',
    controller: expect.stringMatching(/PageController::home$/),
    template: { name: 'home.html.twig' },
    timeMs: expect.any(Number),
    memoryMiB: expect.any(Number),
  });
});

test('counts the deprecations and errors a page logged', async () => {
  const token = await tokenOf('/logs');
  const summary = await parse('/profiler/parsers/toolbar.js', 'parseToolbar', `${APP}/_wdt/${token}`);
  expect(summary.deprecations).toBeGreaterThanOrEqual(1);
  expect(summary.logErrors).toBeGreaterThanOrEqual(1);
  expect(summary.level).toBe('red');
});

test('reads the exception of a failed request', async () => {
  const token = await tokenOf('/error');
  const exception = await parse(
    '/profiler/parsers/exception.js',
    'parseException',
    `${APP}/_profiler/${token}?panel=exception`,
  );
  expect(exception).toEqual({
    class: 'RuntimeException',
    shortClass: 'RuntimeException',
    message: 'Intentional failure raised by the demo.',
  });
});

test('reads the exception markup of Symfony versions before 8.2', async () => {
  const exception = await page.evaluate(async () => {
    const { parseException } = await import('/profiler/parsers/exception.js');
    const { parseHtml } = await import('/shared/html.js');
    return parseException(
      parseHtml(`<div class="exception-hierarchy"><a href="#">RuntimeException</a>
        <a href="#"><abbr title="App\\Exception\\CheckoutFailed">CheckoutFailed</abbr></a></div>
        <h1 class="break-long-words exception-message">Payment   refused</h1>`),
    );
  });
  expect(exception).toEqual({
    class: 'App\\Exception\\CheckoutFailed',
    shortClass: 'CheckoutFailed',
    message: 'Payment refused',
  });
});

test('keeps only static geometry from profiler icons', async () => {
  const markup = await page.evaluate(async () => {
    const { safeSvg } = await import('/shared/svg.js');
    const hostile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)">
      <script>alert(1)</script>
      <style>path { fill: url(https://evil.example/) }</style>
      <foreignObject><iframe src="https://evil.example/"></iframe></foreignObject>
      <use href="https://evil.example/sprite.svg#icon"/>
      <a href="javascript:alert(1)"><path d="M0 0h24"/></a>
      <path d="M1 1h22" fill="url(#x)" stroke="currentColor" style="display:none" onclick="alert(1)"/>
    </svg>`;
    return [safeSvg(hostile)?.outerHTML, safeSvg('<!DOCTYPE svg><svg/>'), safeSvg('<div/>')];
  });
  expect(markup).toEqual([
    '<svg viewBox="0 0 24 24"><path d="M1 1h22" stroke="currentColor"></path></svg>',
    null,
    null,
  ]);
});
