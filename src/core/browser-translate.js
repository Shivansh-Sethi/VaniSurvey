/**
 * On-device translation with the browser's built-in Translator API (desktop Chrome and Edge; not phones,
 * Firefox or Safari). Every method resolves to null / does nothing when the browser can't handle the text,
 * so the caller can use the server instead. It only translates: it cannot transliterate names.
 */

const TRANSLATE_TIMEOUT_MS = 8000;

// Native scripts the browser translator supports. Gujarati, Gurmukhi, Odia and Malayalam are not offered.
const SCRIPTS = [
  ['devanagari', /[ऀ-ॿ]/], // Hindi or Marathi: needs the language detector to tell them apart
  ['bn', /[ঀ-৿]/],
  ['ta', /[஀-௿]/],
  ['te', /[ఀ-౿]/],
  ['kn', /[ಀ-೿]/],
];
const OTHER_SCRIPT = /[؀-ۿ਀-୿ഀ-෿]/;
const ASSAMESE_ONLY = /[ৰৱ]/;

/** The single supported script in the text, or null for English letters, mixed or unsupported scripts. */
function scriptOf(text) {
  const clean = text.replace(/[।॥]/g, ' ');
  if (/[A-Za-z]/.test(clean) || OTHER_SCRIPT.test(clean) || ASSAMESE_ONLY.test(clean)) return null;
  const found = SCRIPTS.filter(([, re]) => re.test(clean)).map(([name]) => name);
  return found.length === 1 ? found[0] : null;
}

const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('browser translation timed out')), ms);
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});

/** @param {{ Translator?: object, LanguageDetector?: object, logger?: object, timeoutMs?: number }} deps */
export function createBrowserTranslator({ Translator, LanguageDetector, logger, timeoutMs = TRANSLATE_TIMEOUT_MS } = {}) {
  const instances = new Map(); // key -> Promise of a created translator or detector

  /** Returns a ready instance, or null. A model that still needs downloading is fetched in the background. */
  async function ready(key, api, options) {
    if (!api) return null;
    if (!instances.has(key)) {
      const status = await api.availability(options);
      if (status === 'unavailable') return null;
      // create() starts any download; browsers only allow that shortly after a click.
      if (!instances.has(key)) {
        const created = api.create(options);
        instances.set(key, created);
        created.catch((err) => {
          instances.delete(key); // try again next time
          logger?.warn('translate.browser_unavailable', { key, error: err });
        });
      }
      if (status !== 'available') return null; // still downloading: don't make the worker wait
    }
    return instances.get(key);
  }

  const translatorFor = (lang) => ready(`translate:${lang}`, Translator, { sourceLanguage: lang, targetLanguage: 'en' });
  const detector = () => ready('detect', LanguageDetector, {});

  async function sourceLanguage(text) {
    const script = scriptOf(text);
    if (script !== 'devanagari') return script;
    const [best] = (await (await detector())?.detect(text)) || [];
    return ['hi', 'mr'].includes(best?.detectedLanguage) ? best.detectedLanguage : null;
  }

  return {
    /** Call from a click, so a first-time model download is allowed to start. */
    async prepare(lang = 'hi') {
      if (!Translator) return;
      try {
        await Promise.all([translatorFor(lang), detector()]);
      } catch (err) {
        logger?.warn('translate.browser_prepare_failed', { error: err });
      }
    },
    /** @returns {Promise<string|null>} the English text, or null if the browser couldn't translate it */
    async translate(text) {
      if (!Translator) return null;
      try {
        return await withTimeout((async () => {
          const lang = await sourceLanguage(text);
          const translator = lang && (await translatorFor(lang));
          return translator ? String(await translator.translate(text)).trim() || null : null;
        })(), timeoutMs);
      } catch (err) {
        logger?.warn('translate.browser_failed', { error: err });
        return null;
      }
    },
  };
}
