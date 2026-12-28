import { defineConfig } from '@playwright/test';

const port = process.env.E2E_PORT ?? '18080';

// End-to-end tests load dist/chrome in Chromium and run it against the demo,
// which is started on its own port. make e2e builds the package first.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  workers: 1,
  reporter: 'list',
  webServer: {
    // Playwright sets BROWSER=none for its servers; the Makefile reads BROWSER.
    command: `make demo-php BROWSER= PORT=${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    // The PHP server logs every request and every kernel event.
    stderr: 'ignore',
    timeout: 60_000,
  },
});
