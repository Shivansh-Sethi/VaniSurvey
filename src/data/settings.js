
import { TEMPLATES, listTemplates } from '../config/templates.js';
import { ValidationError } from '../lib/errors.js';

const SETTINGS_KEY = 'vs_settings';
const PHRASES_KEY = 'vs_cached_phrases';
const MAX_CACHED_PHRASES = 3;
const MIN_PHRASE_LENGTH = 20;

export const LANGUAGES = Object.freeze(['hi-IN', 'en-IN', 'mr-IN', 'bho-IN']);
export const ADAPTER_IDS = Object.freeze(['auto', 'wispr', 'webspeech', 'manual']);

export const DEFAULT_SETTINGS = Object.freeze({
  templateId: TEMPLATES[0].id,
  prefix: TEMPLATES[0].prefix,
  counters: {},
  lang: 'hi-IN',
  forceOffline: false,
  lastDraftId: null,
  adapter: 'auto',
  llmEndpoint: '',
  enumeratorId: '',
});

/** Upper-cases and strips anything other than A-Z, 0-9 and hyphen; max 16 chars. */
export function sanitizePrefix(prefix) {
  return String(prefix ?? '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
}

/** Enumerator identity shown in the audit trail; letters, digits, space, hyphen; max 32 chars. */
export function sanitizeEnumeratorId(id) {
  return String(id ?? '').replace(/[^A-Za-z0-9 -]/g, '').replace(/\s+/g, ' ').trimStart().slice(0, 32);
}

/**
 * Validates an optional verification endpoint. HTTPS is required except for local development hosts.
 * @returns {string} the normalised URL, or '' when blank
 * @throws {ValidationError}
 */
export function validateEndpointUrl(url) {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError(`Invalid endpoint URL: ${trimmed}`, { userMessage: 'Endpoint must be a full URL, e.g. https://example.org/verify' });
  }
  const local = ['localhost', '127.0.0.1'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) {
    throw new ValidationError('Endpoint must use HTTPS', { userMessage: 'Endpoint must use https:// (http is only allowed for localhost).' });
  }
  return parsed.toString();
}

function coerce(raw) {
  const s = { ...DEFAULT_SETTINGS, counters: {} };
  if (!raw || typeof raw !== 'object') return s;
  if (listTemplates().some((t) => t.id === raw.templateId)) s.templateId = raw.templateId;
  if (typeof raw.prefix === 'string' && sanitizePrefix(raw.prefix)) s.prefix = sanitizePrefix(raw.prefix);
  if (raw.counters && typeof raw.counters === 'object') {
    for (const [k, v] of Object.entries(raw.counters)) if (Number.isInteger(v) && v >= 0) s.counters[k] = v;
  }
  if (LANGUAGES.includes(raw.lang)) s.lang = raw.lang;
  if (ADAPTER_IDS.includes(raw.adapter)) s.adapter = raw.adapter;
  s.forceOffline = raw.forceOffline === true;
  if (typeof raw.enumeratorId === 'string') s.enumeratorId = sanitizeEnumeratorId(raw.enumeratorId).trim();
  s.lastDraftId = typeof raw.lastDraftId === 'string' ? raw.lastDraftId : null;
  try {
    s.llmEndpoint = validateEndpointUrl(raw.llmEndpoint);
  } catch {
    s.llmEndpoint = '';
  }
  return s;
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

/** Returns usable storage, falling back to memory when localStorage is missing or blocked (private mode). */
export function resolveStorage(candidate) {
  try {
    if (!candidate) return memoryStorage();
    const probe = '__vs_probe__';
    candidate.setItem(probe, '1');
    candidate.removeItem(probe);
    return candidate;
  } catch {
    return memoryStorage();
  }
}

/**
 * Lightweight settings persisted in localStorage. Corrupt or tampered values fall back to defaults.
 * @param {{ storage?: Storage, logger?: object }} [deps]
 */
export function createSettingsStore({ storage, logger } = {}) {
  const store = resolveStorage(storage);
  let current;
  try {
    current = coerce(JSON.parse(store.getItem(SETTINGS_KEY) || 'null'));
  } catch (err) {
    logger?.warn('settings.corrupt_reset', { error: err });
    current = coerce(null);
  }

  const persist = () => {
    try {
      store.setItem(SETTINGS_KEY, JSON.stringify(current));
    } catch (err) {
      logger?.warn('settings.persist_failed', { error: err });
    }
  };

  return {
    get: () => current,
    /** Applies a validated partial update; throws ValidationError for a bad endpoint. */
    update(patch) {
      const next = { ...current, ...patch };
      if ('prefix' in patch) next.prefix = sanitizePrefix(patch.prefix);
      if ('enumeratorId' in patch) next.enumeratorId = sanitizeEnumeratorId(patch.enumeratorId);
      if ('llmEndpoint' in patch) next.llmEndpoint = validateEndpointUrl(patch.llmEndpoint);
      current = coerce(next);
      if ('prefix' in patch) current.prefix = next.prefix;
      if ('enumeratorId' in patch) current.enumeratorId = next.enumeratorId;
      persist();
      return current;
    },
    /** Previews the next record id without consuming it. */
    peekRecordId() {
      return formatRecordId(current.prefix, (current.counters[current.prefix] || 0) + 1);
    },
    /** Consumes and returns the next record id for the current shift prefix, e.g. HH-UP-004. */
    nextRecordId() {
      const prefix = current.prefix || DEFAULT_SETTINGS.prefix;
      const n = (current.counters[prefix] || 0) + 1;
      current = { ...current, counters: { ...current.counters, [prefix]: n } };
      persist();
      return formatRecordId(prefix, n);
    },
    cachedPhrases() {
      try {
        const list = JSON.parse(store.getItem(PHRASES_KEY) || '[]');
        return Array.isArray(list) ? list.filter((p) => typeof p === 'string').slice(0, MAX_CACHED_PHRASES) : [];
      } catch {
        return [];
      }
    },
    cachePhrase(text) {
      if (typeof text !== 'string' || text.length < MIN_PHRASE_LENGTH) return;
      const list = [text, ...this.cachedPhrases().filter((x) => x !== text)].slice(0, MAX_CACHED_PHRASES);
      try {
        store.setItem(PHRASES_KEY, JSON.stringify(list));
      } catch (err) {
        logger?.warn('settings.cache_phrase_failed', { error: err });
      }
    },
  };
}

export function formatRecordId(prefix, n) {
  return `${prefix}-${String(n).padStart(3, '0')}`;
}
