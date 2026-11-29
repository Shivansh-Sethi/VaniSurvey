/**
 * Typed or dictated dates. Shown and typed day-first (DD/MM/YYYY); stored as YYYY-MM-DD, which the
 * backend validator expects.
 */
import { readEnglishNumbers } from './translate.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_NAMES = new Map(MONTHS.flatMap((m, i) => [[m, i + 1], [m.slice(0, 3), i + 1]]));
MONTH_NAMES.set('sept', 9);

const ORDINALS = {
  first: 'one', second: 'two', third: 'three', fourth: 'four', fifth: 'five', sixth: 'six', seventh: 'seven', eighth: 'eight',
  ninth: 'nine', tenth: 'ten', eleventh: 'eleven', twelfth: 'twelve', thirteenth: 'thirteen', fourteenth: 'fourteen',
  fifteenth: 'fifteen', sixteenth: 'sixteen', seventeenth: 'seventeen', eighteenth: 'eighteen', nineteenth: 'nineteen',
  twentieth: 'twenty', thirtieth: 'thirty',
};

function toIso(year, month, day, today) {
  if (![year, month, day].every(Number.isInteger) || year < 1900) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null; // e.g. 31/02
  const pad = (n) => String(n).padStart(2, '0');
  const iso = `${year}-${pad(month)}-${pad(day)}`;
  const todayIso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  return iso <= todayIso ? iso : null;
}

/** Splits off the year at the end of a list of numbers, joining spoken pairs such as "nineteen ninety". */
function takeYear(numbers, endsInWords) {
  const list = [...numbers];
  const last = list.pop();
  if (last >= 1000) return { year: last, rest: list };
  const century = list.at(-1);
  if (endsInWords && (century === 19 || century === 20) && last >= 10 && last <= 99) {
    list.pop();
    return { year: century * 100 + last, rest: list };
  }
  return null; // a two-digit year is ambiguous
}

/**
 * Reads one complete date: "05/03/1990", "1990-03-05", "5th March 1990", "March 5, 1990",
 * "fifteen eight nineteen forty seven". Never guesses.
 * @returns {string|null} YYYY-MM-DD, or null if incomplete, ambiguous, impossible, before 1900 or in the future
 */
export function parseDate(input, today = new Date()) {
  let text = String(input ?? '').toLowerCase().replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).trim();
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return toIso(Number(iso[1]), Number(iso[2]), Number(iso[3]), today);

  text = text.replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/[/.,\-]+/g, ' ')
    .replace(/\boh\b/g, 'hundred') // "nineteen oh five"
    .replace(/\b[a-z]+\b/g, (w) => ORDINALS[w] || w);
  const words = text.split(/\s+/).filter(Boolean);
  const monthAt = words.flatMap((w, i) => (MONTH_NAMES.has(w) ? [i] : []));
  if (monthAt.length > 1) return null;

  // With a month name, numbers may sit on either side of it ("5 March 1990", "March 5 1990").
  const parts = monthAt.length ? [words.slice(0, monthAt[0]), words.slice(monthAt[0] + 1)] : [words];
  const numbers = parts.flatMap((p) => readEnglishNumbers(p.join(' ')));
  if (!numbers.length) return null;
  const split = takeYear(numbers, !/\d\D*$/.test(words.slice(-2).join(' ')));
  if (!split) return null;
  const { year, rest } = split;
  if (monthAt.length) return rest.length === 1 ? toIso(year, MONTH_NAMES.get(words[monthAt[0]]), rest[0], today) : null;
  return rest.length === 2 ? toIso(year, rest[1], rest[0], today) : null;
}

/** YYYY-MM-DD as DD/MM/YYYY; anything else is returned unchanged. */
export function formatDate(value) {
  const m = String(value ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(value ?? '');
}
