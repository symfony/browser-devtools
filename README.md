# Symfony Browser DevTools

Browser developer tools integration for Symfony applications.


![The Symfony panel in the browser's developer tools](./devtools.gif)

---

Every profiled request of the page, listed in the browser's developer tools, its profile one click away.


## Browsers

Chrome 138+, Firefox 140+ and Safari 18.4+ (macOS).


## Features

 * A **DevTools panel** listing the page's requests, `fetch()` included, with their profiles
 * A **toolbar popup** summing up the current request
 * A **badge** counting the page's requests, red when the last one failed
 * **Per-site settings**: hide the Web Debug Toolbar, notify server errors…
 * **Local only**: watches `localhost` by default, other sites once you add them

## Installation

The extension is not published in the browser stores yet. To build it from the
sources and load it in your browser, see [CONTRIBUTING](.github/CONTRIBUTING.md).

## Resources

 * [Contributing](.github/CONTRIBUTING.md)
 * [Report issues](https://github.com/symfony/browser-devtools/issues) and [send Pull Requests](https://github.com/symfony/browser-devtools/pulls) in the [symfony/browser-devtools repository](https://github.com/symfony/browser-devtools)

## License

Released under the [MIT license](LICENSE).
