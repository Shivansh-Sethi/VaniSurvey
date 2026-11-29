
import { transliterate } from './transliterate.js';

export const FILLERS = Object.freeze([
  'wo kya kehte hain', 'voh kya kehte hain', 'vo kya kehte hain', 'kya kehte hain', 'dekho ji', 'dekhiye ji',
  'dekhiye', 'dekhie', 'dekho', 'matlab', 'umm', 'um', 'uh', 'hmm', 'errr', 'basically',
  'you know', 'achha ji', 'accha ji', 'toh ji',
]);

/** Phrases that signal the speaker is correcting an earlier answer. Matched against folded text. */
export const CORRECTION_PATTERN = /(nahi\s+nahi|nahin\s+nahin|sorry|galti|i mean|actually|correction|maaf|ruko|no no)/;

const FILLER_PATTERNS = FILLERS.map((f) => new RegExp(`\\b${f}\\b[,]?`, 'g'));

/**
 * Collapses common Hinglish spelling variants so vocab and speech match:
 * paanch/panch, hazaar/hajar, kaccha/kacch, teeka/tika.
 * Must be applied identically to both the transcript and every vocabulary term.
 */
export function fold(text) {
  return text
    .replace(/aa+/g, 'a')
    .replace(/ee|ii/g, 'i')
    .replace(/oo|uu/g, 'u')
    .replace(/z/g, 'j')
    .replace(/w/g, 'v')
    .replace(/ph/g, 'f')
    .replace(/([bcdfghjklmnpqrstvxy])h\b/g, '$1');
}

/** Softens transliteration artefacts for display (Kumaar -> Kumar) without the aggressive matching fold. */
export function toDisplay(text) {
  return text.replace(/aa+/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u');
}

/**
 * Prepares a raw transcript for extraction: Roman script, lower case, no noise markers or filler words.
 * @param {string} text
 */
export function normalize(text) {
  let t = transliterate(text).toLowerCase().replace(/\[[^\]]*\]/g, ' ');
  for (const re of FILLER_PATTERNS) t = t.replace(re, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

const NUMBER_WORDS = {
  ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, paach: 5, chhe: 6, chhah: 6, che: 6,
  saha: 6, saat: 7, aath: 8, nau: 9, das: 10, daha: 10, gyarah: 11, barah: 12, terah: 13, chaudah: 14,
  pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20, pachees: 25, tees: 30, chalis: 40,
  pachas: 50, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
};
const FOLDED_NUMBERS = Object.fromEntries(Object.entries(NUMBER_WORDS).map(([k, v]) => [fold(k), v]));

/** Regex source capturing a digit or (folded) number word. */
export const NUMBER_PATTERN = `(?:\\d{1,3}(?:\\.\\d)?|${Object.keys(FOLDED_NUMBERS).sort((a, b) => b.length - a.length).join('|')})`;

/** Parses a token captured by NUMBER_PATTERN. */
export function toNumber(token) {
  return token in FOLDED_NUMBERS ? FOLDED_NUMBERS[token] : parseFloat(token);
}

export const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
