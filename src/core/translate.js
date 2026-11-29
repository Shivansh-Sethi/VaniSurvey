/**
 * Converts one dictated answer to English: on-device with the browser's translator when it can,
 * otherwise through the backend's POST /api/translate.
 */

const TRANSLATE_TIMEOUT_MS = 15000;
// Same ranges as backend/app/services/translator.py: Arabic script and Indic blocks, excluding the danda.
const NON_ENGLISH_SCRIPT = /[؀-ۿऀ-ॣ०-෿]/;

export const needsEnglish = (value) => typeof value === 'string' && NON_ENGLISH_SCRIPT.test(value);

/** Names ('text' fields) keep their words and only change script; everything else is translated by meaning. */
export const translationMode = (fieldType) => (fieldType === 'text' ? 'transliterate' : 'translate');

/** The translate URL that sits beside the extraction endpoint (.../api/extract -> .../api/translate). */
export const translateEndpoint = (extractEndpoint) => (extractEndpoint ? new URL('translate', extractEndpoint).toString() : '');

/**
 * @returns {Promise<string>} the English text
 * @throws on network failure, timeout, a non-2xx status, or a reply that is empty or not in English
 */
export async function translateAnswer({ endpoint, text, fieldType, fetchImpl, timeoutMs = TRANSLATE_TIMEOUT_MS }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ text, mode: translationMode(fieldType) }),
    });
    if (!res.ok) throw new Error(`translator responded ${res.status}`);
    const body = await res.json();
    const out = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!out || needsEnglish(out)) throw new Error('translator did not return English text');
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Browser translation first, the server only when the browser can't do it.
 * Names always go to the server, because the browser translates meaning and cannot transliterate.
 * @param {{ browser?: { translate(text: string): Promise<string|null> }, accept?: (english: string) => boolean,
 *   online: boolean, endpoint: string, text: string, fieldType: string, fetchImpl?: Function }} deps
 *   accept: rejects a browser result that can't be used (e.g. no readable number), so the server is tried
 * @returns {Promise<{ text: string, via: 'browser'|'server' }>}
 */
export async function convertToEnglish({ browser, accept = () => true, online, endpoint, text, fieldType, fetchImpl }) {
  if (browser && translationMode(fieldType) === 'translate') {
    const local = await browser.translate(text);
    if (local && !needsEnglish(local) && accept(local)) return { text: local, via: 'browser' };
  }
  if (!online || !endpoint || !fetchImpl) throw new Error('translator unavailable offline');
  return { text: await translateAnswer({ endpoint, text, fieldType, fetchImpl }), via: 'server' };
}

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = { thousand: 1000, lakh: 100000 };

function wordValue(word) {
  if (UNITS.includes(word)) return UNITS.indexOf(word);
  if (TENS.includes(word)) return (TENS.indexOf(word) + 2) * 10;
  return null;
}

/** Every number in an English phrase, in order: "twenty-five" is [25], "two or three" is [2, 3]. */
export function readEnglishNumbers(text) {
  const tokens = String(text ?? '').toLowerCase().replace(/(\d),(?=\d)/g, '$1').match(/\d+(?:\.\d+)?|[a-z]+/g) || [];
  const found = [];
  let total = 0;
  let part = null;
  let last = null; // kind of the previous number word, to tell "twenty five" (25) from "two three" (two numbers)
  const flush = () => {
    if (part !== null) found.push(total + part);
    total = 0;
    part = null;
    last = null;
  };
  for (const token of tokens) {
    const value = wordValue(token);
    if (/^\d/.test(token)) {
      flush();
      found.push(Number(token));
    } else if (value !== null) {
      const joins = (last === 'tens' && value > 0 && value < 10) || last === 'scale';
      if (part !== null && !joins) flush();
      part = (part ?? 0) + value;
      last = value >= 20 ? 'tens' : 'unit';
    } else if (token === 'hundred' && part !== null) {
      part *= 100;
      last = 'scale';
    } else if (SCALES[token] && part !== null) {
      total += part * SCALES[token];
      part = 0;
      last = 'scale';
    } else if (!(token === 'and' && last === 'scale')) {
      flush();
    }
  }
  flush();
  return found;
}

/**
 * Reads the single number in an English answer: "5", "Five people", "twenty-five".
 * @returns {number|null} null when there is no number, or more than one (never guess)
 */
export function parseEnglishNumber(text) {
  const found = readEnglishNumbers(text);
  return found.length === 1 ? found[0] : null;
}
