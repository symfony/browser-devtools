/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

/**
 * @typedef {object} Site
 * @property {string} origin
 * @property {boolean} enabled
 * @property {string|null} profilerBase  Derived from the first X-Debug-Token-Link seen.
 * @property {boolean} hideToolbar  The toolbar leaves the page; DevTools shows its data.
 * @property {{ enabled: boolean }} poll
 * @property {{ on5xx: boolean }} alerts
 */

/**
 * @typedef {object} ProfileEntry
 * @property {string} id  Origin-scoped profile identity.
 * @property {string} token
 * @property {string} origin
 * @property {string|null} link  Absolute profiler URL from X-Debug-Token-Link.
 * @property {string} url
 * @property {string|null} method
 * @property {number|null} status
 * @property {string} type  webRequest resource type, or 'polled'.
 * @property {number} tabId
 * @property {number} startedAt
 * @property {string|null} [requestId]
 * @property {number|null} headersMs  Network time until response headers.
 * @property {'observed'|'polled'} source
 * @property {string|null} toolbarHtml  Raw _wdt fragment, parsed in a DOM context.
 * @property {ToolbarSummary|null} summary
 * @property {ProfilerPanel[]|null} [panels]
 * @property {ExceptionSummary|null} [exception]
 */

/**
 * @typedef {object} ToolbarSummary
 * @property {string|null} route
 * @property {string|null} controller
 * @property {string|null} controllerLink  Editor link rendered by Symfony.
 * @property {{ name: string, link: string|null }|null} template
 * @property {boolean} editorUnset  Symfony rendered file:// links: SYMFONY_IDE is not set.
 * @property {number|null} timeMs
 * @property {number|null} memoryMiB
 * @property {number|null} queryCount
 * @property {number|null} deprecations
 * @property {number|null} logErrors
 * @property {'green'|'yellow'|'red'|'none'} level
 */

/**
 * @typedef {object} ProfilerPanel
 * @property {string} name
 * @property {string} label
 * @property {string|null} count
 * @property {'none'|'green'|'blue'|'yellow'|'red'} level
 * @property {boolean} disabled
 * @property {string|null} icon
 */

/**
 * @typedef {object} ExceptionSummary
 * @property {string|null} class
 * @property {string|null} shortClass
 * @property {string} message
 */

// Types only: the export makes this file a module that JSDoc imports can name.
export {};
