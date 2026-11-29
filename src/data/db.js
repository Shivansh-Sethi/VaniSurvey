
import { StorageError } from '../lib/errors.js';

const DB_NAME = 'vanisurvey';
const DB_VERSION = 2;
// 'server' simulates the backend so the supervisor dashboard has synced data to read in the prototype.
export const STORES = Object.freeze({ records: 'records', queue: 'queue', server: 'server' });

/**
 * Key-value store interface shared by the IndexedDB and in-memory implementations.
 * @typedef {{ put(store: string, value: object): Promise<void>, get(store: string, key: string): Promise<object|undefined>,
 *   getAll(store: string): Promise<object[]>, delete(store: string, key: string): Promise<void>, kind: string }} KeyValueStore
 */

function wrapRequest(tx, request, op) {
  return new Promise((resolve, reject) => {
    const fail = () => {
      const err = tx.error || request.error;
      const quota = err && err.name === 'QuotaExceededError';
      reject(new StorageError(`IndexedDB ${op} failed: ${err?.name || 'unknown'}`, {
        cause: err,
        userMessage: quota ? 'Phone storage is full. Sync or delete old surveys to continue.' : undefined,
      }));
    };
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = fail;
    tx.onabort = fail;
  });
}

/**
 * Opens the IndexedDB database used for survey records and the offline queue.
 * @param {IDBFactory} factory
 * @param {{ onBlocked?: () => void, onVersionChange?: () => void }} [hooks]
 *   onBlocked: an older tab holds the database open, so the upgrade waits (it is not a failure);
 *   onVersionChange: a newer tab needs to upgrade; this connection closes so it is never the blocker.
 * @returns {Promise<KeyValueStore>}
 */
export function openIndexedDbStore(factory, { onBlocked, onVersionChange } = {}) {
  if (!factory) return Promise.reject(new StorageError('IndexedDB is not available', { reason: 'unsupported' }));
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = factory.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(new StorageError('IndexedDB open threw', { cause: err, reason: err?.name }));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'record_id' });
      }
    };
    req.onblocked = () => onBlocked?.();
    req.onerror = () => reject(new StorageError('IndexedDB open failed', { cause: req.error, reason: req.error?.name }));
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        onVersionChange?.();
      };
      const run = (store, mode, op, fn) => {
        try {
          const tx = db.transaction(store, mode);
          return wrapRequest(tx, fn(tx.objectStore(store)), op);
        } catch (err) {
          return Promise.reject(new StorageError(`IndexedDB ${op} threw`, { cause: err }));
        }
      };
      resolve({
        kind: 'indexeddb',
        put: (store, value) => run(store, 'readwrite', 'put', (o) => o.put(value)).then(() => undefined),
        get: (store, key) => run(store, 'readonly', 'get', (o) => o.get(key)),
        getAll: (store) => run(store, 'readonly', 'getAll', (o) => o.getAll()),
        delete: (store, key) => run(store, 'readwrite', 'delete', (o) => o.delete(key)).then(() => undefined),
      });
    };
  });
}

const FAILURE_MESSAGES = {
  VersionError: 'Saved data on this device is from a newer VaniSurvey version. Reload the page (Cmd/Ctrl+Shift+R).',
  SecurityError: 'This browser is blocking device storage (private window or site-data setting). Allow site data for this page, or use a normal window.',
  InvalidStateError: 'This browser is blocking device storage (private window). Allow site data for this page, or use a normal window.',
  QuotaExceededError: 'Phone storage is full. Free up space and reload.',
  unsupported: 'This browser has no device storage (IndexedDB).',
};

/** Explains why IndexedDB could not be used, for the on-screen banner. Pure. */
export function storageFailureMessage(reason) {
  const why = FAILURE_MESSAGES[reason] || `Device storage could not be opened${reason ? ` (${reason})` : ''}. Reload the page; if it persists, check browser site-data settings.`;
  return `${why} Until then, surveys are kept only while this tab is open - sync often.`;
}

/** In-memory store used in tests and as a fallback when IndexedDB is unavailable. Values are cloned like IDB. */
export function createMemoryStore() {
  const stores = new Map(Object.values(STORES).map((name) => [name, new Map()]));
  const table = (name) => {
    if (!stores.has(name)) throw new StorageError(`Unknown store ${name}`);
    return stores.get(name);
  };
  const clone = (v) => (v === undefined ? undefined : structuredClone(v));
  return {
    kind: 'memory',
    put: async (store, value) => { table(store).set(value.record_id, clone(value)); },
    get: async (store, key) => clone(table(store).get(key)),
    getAll: async (store) => [...table(store).values()].map(clone),
    delete: async (store, key) => { table(store).delete(key); },
  };
}

