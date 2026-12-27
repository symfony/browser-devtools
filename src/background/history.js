/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import {
  MAX_ENTRY_BYTES,
  MAX_HISTORY_AGE_MS,
  MAX_HISTORY_BYTES,
  MAX_HISTORY_ENTRIES,
  MAX_ORIGIN_ENTRIES,
  MAX_ORIGIN_HISTORY_BYTES,
} from '../shared/limits.js';
import { profileId } from '../shared/profile-id.js';

const DB_NAME = 'symfony-devtools';
const STORE = 'profiles';
const META = 'profile-sizes';
const encoder = new TextEncoder();

/** @typedef {import('../shared/model.js').ProfileEntry} ProfileEntry */
/** @typedef {{ generation?: string, signal?: AbortSignal }} CollectionGuard */
/** @typedef {Omit<ProfileEntry, 'id'> & { id?: string }} EntryInput */
/** @typedef {{ id: string, origin: string, startedAt: number, bytes: number }} StoredSize */
/** @typedef {{ type: 'removed', ids: string[], origin?: string|null }} RemovalEvent */
/** @typedef {(entry: ProfileEntry, previous: ProfileEntry|null) => void|Promise<void>} EntryListener */
/** @typedef {(event: RemovalEvent) => void|Promise<void>} RemovalListener */

// All record changes and retention decisions commit in one transaction.
export function createHistory() {
  /** @type {Set<EntryListener>} */
  const entryListeners = new Set();
  /** @type {Set<RemovalListener>} */
  const removalListeners = new Set();
  /** @type {Map<string, number>} */
  const epochs = new Map();
  let globalEpoch = 0;
  /** @type {Promise<IDBDatabase>|null} */
  let dbPromise = null;
  // Sizes of the stored entries, read once and kept up to date by each write.
  // A write that fails or is cancelled drops them, to be read again.
  /** @type {Map<string, StoredSize>|null} */
  let sizes = null;

  /** @param {string} origin */
  function generation(origin) {
    return `${globalEpoch}:${epochs.get(origin) ?? 0}`;
  }

  /** @returns {Promise<IDBDatabase>} */
  function db() {
    dbPromise ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('origin', 'origin');
        store.createIndex('startedAt', 'startedAt');
        request.result.createObjectStore(META, { keyPath: 'id' });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          dbPromise = null;
        };
        // Closed by the browser, when its data is cleared: open another.
        request.result.onclose = () => {
          dbPromise = null;
        };
        resolve(request.result);
      };
      request.onerror = () => {
        dbPromise = null;
        reject(request.error);
      };
    });
    return dbPromise;
  }

  /**
   * @template T
   * @param {'readonly'|'readwrite'} mode
   * @param {(store: IDBObjectStore, metadata: IDBObjectStore) => () => T} action
   * @param {AbortSignal} [signal]
   * @returns {Promise<T>}
   */
  async function run(mode, action, signal = undefined) {
    let database = await db();
    if (signal?.aborted) {
      throw new DOMException('Collection cancelled', 'AbortError');
    }
    /** @type {IDBTransaction} */
    let tx;
    try {
      tx = database.transaction([STORE, META], mode);
    } catch (error) {
      // A connection closing before its close event: open another, once.
      if (/** @type {{ name?: unknown }|null} */ (error)?.name !== 'InvalidStateError') {
        throw error;
      }
      dbPromise = null;
      database = await db();
      tx = database.transaction([STORE, META], mode);
    }
    return new Promise((resolve, reject) => {
      const cancel = () => {
        sizes = null;
        try {
          tx.abort();
        } catch {
          // The transaction may already have committed before its completion event.
        }
      };
      signal?.addEventListener('abort', cancel, { once: true });
      const release = () => signal?.removeEventListener('abort', cancel);
      let result;
      try {
        result = action(tx.objectStore(STORE), tx.objectStore(META));
      } catch (error) {
        sizes = null;
        release();
        tx.abort();
        reject(error);
        return;
      }
      // Dispatched with the failing request, before another transaction starts.
      tx.onerror = () => {
        sizes = null;
      };
      tx.oncomplete = () => {
        release();
        resolve(result());
      };
      tx.onabort = () => {
        sizes = null;
        release();
        reject(signal?.aborted ? new DOMException('Collection cancelled', 'AbortError') : tx.error);
      };
    });
  }

  /**
   * @param {string} token
   * @param {string} origin
   * @returns {Promise<ProfileEntry|null>}
   */
  async function get(token, origin) {
    if (!origin) {
      return null;
    }
    return run('readonly', (store) => {
      const request = store.get(profileId(origin, token));
      return () => request.result ?? null;
    });
  }

  /**
   * Entries newest first. A site's entries come from its index, at most
   * MAX_ORIGIN_ENTRIES of them; other lists walk the history from the newest
   * entry down to `since`, so neither reads every site's entries for one tab.
   *
   * @param {{ origin?: string|null, tabId?: number|null, since?: number|null, limit?: number }} [options]
   * @returns {Promise<ProfileEntry[]>}
   */
  async function list({ origin = null, tabId = null, since = null, limit = MAX_HISTORY_ENTRIES } = {}) {
    /** @param {ProfileEntry} entry */
    const wanted = (entry) => (tabId === null || entry.tabId === tabId) && (since === null || entry.startedAt >= since);
    return run('readonly', (store) => {
      if (origin) {
        const request = store.index('origin').getAll(IDBKeyRange.only(origin));
        return () =>
          /** @type {ProfileEntry[]} */ (request.result)
            .filter(wanted)
            .sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : -1))
            .slice(0, limit);
      }
      /** @type {ProfileEntry[]} */
      const entries = [];
      const range = since === null ? null : IDBKeyRange.lowerBound(since);
      const request = store.index('startedAt').openCursor(range, 'prev');
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || entries.length >= limit) {
          return;
        }
        if (wanted(cursor.value)) {
          entries.push(cursor.value);
        }
        cursor.continue();
      };
      return () => entries;
    });
  }

  /**
   * @param {IDBObjectStore} metadata
   * @param {(sizes: Map<string, StoredSize>) => void} use
   */
  function storedSizes(metadata, use) {
    if (sizes) {
      use(sizes);
      return;
    }
    const request = metadata.getAll();
    request.onsuccess = () => {
      sizes = new Map(/** @type {StoredSize[]} */ (request.result).map((row) => [row.id, row]));
      use(sizes);
    };
  }

  /**
   * @param {string} token
   * @param {string} origin
   * @param {(previous: ProfileEntry|null) => EntryInput|null} transform
   * @param {CollectionGuard} guard
   * @returns {Promise<ProfileEntry|null>}
   */
  async function mutate(token, origin, transform, guard) {
    if (!origin) {
      throw new Error('A profile origin is required');
    }
    const id = profileId(origin, token);
    /** @type {ProfileEntry|null} */
    let previous = null;
    /** @type {ProfileEntry|null} */
    let next = null;
    /** @type {string[]} */
    let removed = [];
    try {
      await run(
        'readwrite',
        (store, metadata) => {
          const request = store.get(id);
          request.onsuccess = () => {
            if (guard.signal?.aborted || (guard.generation !== undefined && guard.generation !== generation(origin))) {
              return;
            }
            previous = request.result ?? null;
            const entry = transform(previous);
            if (!entry) {
              return;
            }
            next = { ...entry, id, origin, token };
            if (next.summary) {
              next.toolbarHtml = null;
            }
            const bytes = sizeOf(next);
            if (bytes > MAX_ENTRY_BYTES) {
              next = null;
              return;
            }
            store.put(next);
            const row = { id, origin, startedAt: next.startedAt, bytes };
            metadata.put(row);
            storedSizes(metadata, (known) => {
              known.set(id, row);
              removed = pruneRecords(store, metadata, known);
              if (removed.includes(id)) {
                next = null;
              }
            });
          };
          return () => next;
        },
        guard.signal,
      );
    } catch (error) {
      // A request that throws also aborts with an AbortError: only a
      // cancelled write is not an error.
      if (guard.signal?.aborted && /** @type {{ name?: unknown }|null|undefined} */ (error)?.name === 'AbortError') {
        return null;
      }
      throw error;
    }
    if (removed.length) {
      publish(removalListeners, { type: 'removed', ids: removed });
    }
    if (next) {
      publish(entryListeners, next, previous);
    }
    return next;
  }

  /**
   * @param {EntryInput} entry
   * @param {CollectionGuard} guard
   * @returns {Promise<ProfileEntry|null>}
   */
  function upsert(entry, guard = {}) {
    return mutate(entry.token, entry.origin, (existing) => (existing ? mergeEntries(existing, entry) : entry), guard);
  }

  /**
   * @param {string} token
   * @param {Partial<Pick<ProfileEntry, 'summary'|'panels'|'exception'|'toolbarHtml'>>} fields
   * @param {string} origin
   * @param {CollectionGuard} guard
   * @returns {Promise<ProfileEntry|null>}
   */
  function patch(token, fields, origin, guard = {}) {
    return mutate(token, origin, (existing) => (existing ? { ...existing, ...fields } : null), guard);
  }

  /** @param {string|null} origin */
  function clear(origin = null) {
    // Invalidate outstanding collection immediately, before the DB opens.
    if (origin) {
      epochs.set(origin, (epochs.get(origin) ?? 0) + 1);
    } else {
      globalEpoch += 1;
      epochs.clear();
    }
    return run('readwrite', (store, metadata) => {
      /** @type {string[]} */
      const ids = [];
      const request = origin ? store.index('origin').openCursor(IDBKeyRange.only(origin)) : store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          return;
        }
        ids.push(cursor.value.id);
        sizes?.delete(cursor.value.id);
        metadata.delete(cursor.value.id);
        cursor.delete();
        cursor.continue();
      };
      return () => ids;
    }).then((ids) => {
      publish(removalListeners, { type: 'removed', ids, origin });
    });
  }

  /** @param {EntryListener} fn */
  function subscribe(fn) {
    entryListeners.add(fn);
    return () => entryListeners.delete(fn);
  }

  /** @param {RemovalListener} fn */
  function subscribeRemovals(fn) {
    removalListeners.add(fn);
    return () => removalListeners.delete(fn);
  }

  return { get, list, upsert, patch, clear, generation, subscribe, subscribeRemovals };
}

/** @param {unknown} entry */
function sizeOf(entry) {
  return encoder.encode(JSON.stringify(entry)).byteLength;
}

// Retention is decided from the sizes kept in memory, never from the stored
// entries and their toolbar fragments. Returns the ids it removes.
/**
 * @param {IDBObjectStore} store
 * @param {IDBObjectStore} metadata
 * @param {Map<string, StoredSize>} sizes
 * @returns {string[]}
 */
function pruneRecords(store, metadata, sizes) {
  const rows = [...sizes.values()].sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id));
  /** @type {Map<string, { bytes: number, count: number }>} */
  const origins = new Map();
  let totalBytes = 0;
  let totalCount = 0;
  /** @type {string[]} */
  const removed = [];
  const oldest = Date.now() - MAX_HISTORY_AGE_MS;
  for (const row of rows) {
    const origin = origins.get(row.origin) ?? { bytes: 0, count: 0 };
    if (
      row.startedAt < oldest ||
      totalCount >= MAX_HISTORY_ENTRIES ||
      totalBytes + row.bytes > MAX_HISTORY_BYTES ||
      origin.count >= MAX_ORIGIN_ENTRIES ||
      origin.bytes + row.bytes > MAX_ORIGIN_HISTORY_BYTES
    ) {
      store.delete(row.id);
      metadata.delete(row.id);
      sizes.delete(row.id);
      removed.push(row.id);
      continue;
    }
    totalCount += 1;
    totalBytes += row.bytes;
    origin.count += 1;
    origin.bytes += row.bytes;
    origins.set(row.origin, origin);
  }
  return removed;
}

/**
 * @template {unknown[]} Args
 * @param {Set<(...args: Args) => unknown>} listeners
 * @param {Args} args
 */
function publish(listeners, ...args) {
  for (const listener of listeners) {
    try {
      Promise.resolve(listener(...args)).catch((error) => console.error('History listener failed', error));
    } catch (error) {
      console.error('History listener failed', error);
    }
  }
}

/**
 * @param {ProfileEntry} existing
 * @param {EntryInput} incoming
 * @returns {ProfileEntry}
 */
function mergeEntries(existing, incoming) {
  const [low, high] = existing.source === 'observed' ? [incoming, existing] : [existing, incoming];
  return {
    ...low,
    ...high,
    id: existing.id,
    status: high.status ?? low.status,
    method: high.method ?? low.method,
    headersMs: high.headersMs ?? low.headersMs,
    link: high.link ?? low.link,
    toolbarHtml: existing.toolbarHtml ?? incoming.toolbarHtml ?? null,
    summary: existing.summary ?? incoming.summary ?? null,
    source: existing.source === 'observed' || incoming.source === 'observed' ? 'observed' : 'polled',
  };
}
