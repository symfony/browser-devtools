Contributing
============

Symfony Browser DevTools follows the
[Symfony contribution guide](https://symfony.com/doc/current/contributing/index.html).
This page explains how to run the extension and its tests on your machine.

Requirements
------------

* Node.js 24.2 or later;
* PHP 8.4 or later and Composer, for the demo application;
* Chrome 138+, Firefox 140+ or Safari 18.4+ (Safari needs macOS and Xcode).

Install the development dependencies once:

```bash
make install
```

`make help` lists every target.

Build
-----

The extension has no bundler: `src/` holds the shared code and
`platforms/<browser>/` what differs per browser. `make build` writes one
package per browser into `dist/`:

```bash
make build                  # dist/chrome, dist/firefox and dist/safari
make build BROWSER=firefox  # one browser only
```

Run the build again after each change, then reload the extension.

Demo application
----------------

`demo/` is a small Symfony application with the profiler enabled. Each link of
its home page produces one kind of profile: a slow response, logs, a redirect,
a 404, a 500, `fetch()` calls, cross-origin calls and a form.

```bash
make demo-php               # http://127.0.0.1:8000/
make demo-php PORT=8001     # on another port
make demo-cli               # with the Symfony CLI
make demo-franken           # with FrankenPHP in Docker
```

The extension watches `localhost`, `127.0.0.1` and `*.localhost` by default.

Run the extension
-----------------

### Chrome

1. Open `chrome://extensions` and turn on *Developer mode*.
2. Click *Load unpacked* and select `dist/chrome`.
3. Open the demo, then the DevTools: the panel is the *Symfony* tab.

After a rebuild, click the reload button of the extension, then close and
reopen the DevTools.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click *Load Temporary Add-on* and select `dist/firefox/manifest.json`.
3. Open the demo, then the developer tools: the panel is the *Symfony* tab.

After a rebuild, click *Reload* next to the extension. Firefox removes a
temporary add-on when it quits.

### Safari

Safari loads extensions from a macOS app:

```bash
make safari-app
open "dist/xcode/Build/Products/Release/Symfony Dev Tools.app"
```

1. In Safari, open *Settings → Advanced* and check *Show features for web
   developers*.
2. In *Settings → Developer*, check *Allow unsigned extensions*. Safari forgets
   this setting each time it quits.
3. Launch the app once and quit it; then enable *Symfony Dev Tools* in
   *Settings → Extensions*.
4. Open the demo, click the extension button and allow it on the site.
5. Open the Web Inspector (<kbd>⌥⌘I</kbd>): the panel is the *Symfony* tab.

After `make safari-app`, launch the app again, then uncheck and check the
extension in *Settings → Extensions* so that Safari loads the new version.

Tests
-----

```bash
make test   # unit tests, with Node.js only
make e2e    # Chromium end-to-end tests
make check  # unit tests, lint, type checks and dependency audits
```

`make e2e` builds the Chrome package and starts its own demo on port 18080
(`E2E_PORT` changes it). The first run may ask for
`npx playwright install chromium`.

Firefox and Safari have no automated end-to-end tests: Playwright cannot load
extensions in them. Check changes in those browsers by hand, with the demo.

Run `make check` and `make e2e` before submitting a change.
