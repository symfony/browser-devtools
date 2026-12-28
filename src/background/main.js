/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { api } from '../shared/browser.js';
import { createAlerts } from './alerts.js';
import { createContentScripts } from './content-scripts.js';
import { createEnricher } from './enricher.js';
import { createHistory } from './history.js';
import { createHub } from './hub.js';
import { createIcon } from './icon.js';
import { createObserver } from './observer.js';
import { createPoller } from './poller.js';
import { createReadiness } from './readiness.js';
// Chosen at build time: platforms/<browser>/background/rules-engine.js replaces
// this default where a browser needs its own.
import { rules } from './rules-engine.js';
import { createSiteEffects } from './site-effects.js';
import { createSites } from './sites.js';

// Wiring only. Every listener below is registered synchronously so a
// restarted service worker picks events up from the first one.
const sites = createSites();
const history = createHistory();
const enricher = createEnricher({ sites, history });
const poller = createPoller({ sites, history });
const alerts = createAlerts({ sites, history });
const icon = createIcon({ history, sites });
const contentScripts = createContentScripts({ sites });
const observer = createObserver({ sites, history, icon });
const siteEffects = createSiteEffects({ sites, rules, contentScripts });
const ready = createReadiness({ sites, siteEffects });
const hub = createHub({ api, sites, history, enricher, poller, siteEffects, ready });

rules.install();
observer.install();
enricher.install();
poller.install();
alerts.install();
icon.install();
hub.install();
contentScripts.install();
siteEffects.install();

function start() {
  return ready().catch((error) => console.error('Starting the extension failed', error));
}
start();
// These listeners wake the worker when the browser starts or the extension
// installs: session network rules are gone by then and start() restores them.
api.runtime.onInstalled.addListener(start);
api.runtime.onStartup.addListener(start);
