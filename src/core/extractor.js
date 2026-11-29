// Generated with qStack
import { CORRECTION_PATTERN, NUMBER_PATTERN, escapeRegExp, fold, normalize, toDisplay, toNumber } from './normalize.js';
import { FIELD_TYPES } from '../config/templates.js';
import { ValidationError } from '../lib/errors.js';

const CONFIDENCE = Object.freeze({ high: 0.9, amount: 0.85, none: 0.8, text: 0.75, summary: 0.7, weak: 0.6 });
const NAME_STOP = '(?:hai|\bhain|\bji\b|\bjee\b|aur|\bh\b|and|\bis\b|ka|\bki\b|ke|\bse\b|hoon|\bhum\b|aahe|\bjahe\b)';
const NAME_CAPTURE = `(?!kya\b|kaun\b|bataiye\b|batao\b|kay\b)([a-z]{2,}(?:\s+(?!${NAME_STOP})[a-z]{2,}){0,2})`;
const NAME_PATTERNS = [
  new RegExp(`\\b(?:naam|nam|name|naav|nav)\\s+(?:hai\\s+|is\\s+|hain\\s+|aahe\\s+)?${NAME_CAPTURE}`, 'g'),
  new RegExp(`\\b(?:mukhiya|head)\\s+(?:hain\\s+|hai\\s+|is\\s+)?${NAME_CAPTURE}`, 'g'),
  new RegExp(`\\bmain\\s+${NAME_CAPTURE}\\s+(?:bol rahi|bol raha)\\b`, 'g'),
];
const SUMMARY_WINDOW = { before: 2, after: 5, maxClauseWords: 12 };

const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const capitalise = (s) => s[0].toUpperCase() + s.slice(1);

/**
 * Chooses among candidate mentions: the earliest wins, unless a later, different value follows a
 * self-correction marker ("nahi nahi", "sorry"), in which case the correction wins.
 * @param {string} text folded text the match indices refer to
 * @param {{ i: number, len: number, value: unknown }[]} matches
 */
export function pickMention(text, matches) {
  if (!matches.length) return null;
  const sorted = [...matches].sort((a, b) => a.i - b.i || b.len - a.len);
  let chosen = sorted[0];
  let corrected = false;
  for (const m of sorted.slice(1)) {
    const gap = text.slice(chosen.i + chosen.len, m.i);
    if (m.i >= chosen.i + chosen.len && m.value !== chosen.value && CORRECTION_PATTERN.test(gap)) {
      chosen = m;
      corrected = true;
    }
  }
  return { ...chosen, corrected };
}

/** Edit distance, used for accent/typo-tolerant matching of single-word vocabulary. */
export function levenshtein(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

const collect = (text, re, toValue) => [...text.matchAll(re)].map((m) => ({ i: m.index, len: m[0].length, value: toValue(m) }));

function extractNumber(field, t, opts) {
  const cues = fold(field.cues);
  const matches = [
    ...collect(t, new RegExp(`\\b${NUMBER_PATTERN}\\s+(?:[a-z]+\\s+){0,2}(?:${cues})\\b`, 'g'), (m) => toNumber(m[1])),
    ...collect(t, new RegExp(`\\b(?:${cues})\\s+(?:[a-z]+\\s+){0,3}${NUMBER_PATTERN}\\b`, 'g'), (m) => toNumber(m[1])),
  ];
  let confidence = CONFIDENCE.high;
  if (!matches.length && opts.single) {
    matches.push(...collect(t, new RegExp(`\\b${NUMBER_PATTERN}\\b`, 'g'), (m) => toNumber(m[1])));
    confidence = CONFIDENCE.weak + 0.1;
  }
  const p = pickMention(t, matches);
  return p && { value: p.value, confidence, corrected: p.corrected };
}

function extractEnum(field, t, opts) {
  const matches = [];
  for (const [value, synonyms] of Object.entries(field.options)) {
    for (const s of synonyms) matches.push(...collect(t, new RegExp(`\\b${escapeRegExp(fold(s))}\\b`, 'g'), () => value));
  }
  let p = pickMention(t, matches);
  if (p) return { value: p.value, confidence: CONFIDENCE.high, corrected: p.corrected };
  if (!opts.relaxed && !opts.single) return null;

  const words = [...t.matchAll(/[a-z]{4,}/g)];
  for (const [value, synonyms] of Object.entries(field.options)) {
    for (const raw of synonyms) {
      const s = fold(raw);
      if (s.includes(' ') || s.length < 4) continue;
      const tolerance = s.length > 6 ? 2 : 1;
      for (const w of words) if (levenshtein(w[0], s) <= tolerance) matches.push({ i: w.index, len: w[0].length, value });
    }
  }
  if (opts.single) {
    for (const [value, words] of Object.entries(field.answerWords || {})) {
      for (const w of words) matches.push(...collect(t, new RegExp(`\\b${escapeRegExp(fold(w))}\\b`, 'g'), () => value));
    }
    for (const value of Object.keys(field.options)) {
      const i = t.indexOf(fold(value.toLowerCase()).split(/[/ ]/)[0]);
      if (i >= 0) matches.push({ i, len: value.length, value });
    }
  }
  p = pickMention(t, matches);
  return p && { value: p.value, confidence: CONFIDENCE.weak, corrected: p.corrected };
}

function bucketFor(field, amount) {
  const bucket = field.buckets.find(([limit]) => amount < limit || (limit === 25000 && amount === 25000));
  return bucket ? bucket[1] : null;
}

function extractAmount(field, t, opts) {
  const unitRe = new RegExp(
    `\\b${NUMBER_PATTERN}\\s*(hajar|thousand|k|lakh|lac)\\b(?:\\s+(?:rupaye|\\s*|rupay|\\s*|rs|\\s*|rupees|\\s*)?(se|\\s*|kam|se|\\s*|jyad|less|more|below|above))?`,
    'g',
  );
  const matches = collect(t, unitRe, (m) => {
    const base = toNumber(m[1]) * (/lakh|lac/.test(m[2]) ? 100000 : 1000);
    if (!m[3]) return base;
    return base + (/kam|less|below/.test(m[3]) ? -1 : 1);
  });
  matches.push(...collect(t, /(?:rs\.?\s*)?\b(\d{1,3}(?:,\d{3})+|\d{4,6})\b/g, (m) => Number(m[1].replace(/,/g, ''))));
  const p = pickMention(t, matches);
  const value = p && bucketFor(field, p.value);
  if (value) return { value, confidence: CONFIDENCE.amount, corrected: p.corrected };
  return extractEnum(field, t, opts);
}

function extractText(field, t, opts, raw) {
  if (field.nameLike === false && !opts.single) return null; // e.g. a house number: name patterns don't apply
  const show = opts.fromDevanagari ? toDisplay : (x) => x;
  const matches = NAME_PATTERNS.flatMap((re) => collect(raw, re, (m) => titleCase(show(m[1].trim()))));
  const p = pickMention(raw, matches);
  if (p) return { value: p.value, confidence: CONFIDENCE.text, corrected: p.corrected };
  if (opts.single && raw) {
    return { value: titleCase(show(raw.replace(/[.,!?]/g, '').split(' ').slice(0, 4).join(' '))), confidence: CONFIDENCE.weak };
  }
  return null;
}

function keywordWindows(clause, keywordRes) {
  const words = clause.split(' ');
  if (words.length <= SUMMARY_WINDOW.maxClauseWords) {
    return keywordRes.some((k) => k.test(fold(clause))) ? [clause] : [];
  }
  // Unpunctuated speech arrives as one long run; keep only a few words around each keyword.
  const windows = [];
  let end = -1;
  words.forEach((w, i) => {
    if (i <= end || !keywordRes.some((k) => k.test(fold(w)))) return;
    const from = Math.max(0, i - SUMMARY_WINDOW.before, end + 1);
    end = Math.min(i + SUMMARY_WINDOW.after, words.length - 1);
    windows.push(words.slice(from, end + 1).join(' '));
  });
  return windows;
}

function extractSummary(field, t, opts, raw) {
  if (field.none.some((n) => t.includes(fold(n)))) return { value: 'None', confidence: CONFIDENCE.none };
  const keywordRes = field.keywords.map((k) => new RegExp(`\\b${escapeRegExp(fold(k))}\\b`));
  const clauses = raw.split(/[.;!?।]+/).map((c) => c.trim()).filter(Boolean);
  const hits = clauses.flatMap((c) => keywordWindows(c, keywordRes));
  if (hits.length) return { value: capitalise(opts.fromDevanagari ? toDisplay(hits.join('; ')) : hits.join('; ')), confidence: CONFIDENCE.summary };
  if (opts.single && raw) return { value: capitalise(raw), confidence: CONFIDENCE.weak };
  return null;
}

/** Offline, only an explicit YYYY-MM-DD is trusted; spoken dates are left to the server or typed in. */
function extractDate(field, t, opts) {
  if (!opts.single) return null; // a bare date in a conversation may not be the one this question asks for
  const m = t.match(/\b\d{4}-\d{2}-\d{2}\b/);
  return m && { value: m[0], confidence: CONFIDENCE.weak };
}

const EXTRACTORS = Object.freeze({
  date: extractDate,
  number: extractNumber,
  enum: extractEnum,
  amount: extractAmount,
  text: extractText,
  summary: extractSummary,
});

function assertTemplate(template) {
  if (!template || !Array.isArray(template.fields)) throw new ValidationError('template.fields must be an array');
  for (const f of template.fields) {
    if (!FIELD_TYPES.includes(f.type)) throw new ValidationError(`Unsupported field type "${f.type}" on ${f.key}`);
  }
}

/**
 * Extracts every field of the template from one doorstep transcript in a single pass.
 * @param {string} transcript Hinglish, English or Devanagari text
 * @param {{ fields: object[] }} template
 * @param {{ onlyKeys?: string[], relaxed?: boolean, single?: boolean }} [opts]
 *   relaxed: allow fuzzy vocabulary matches; single: the text answers exactly one field (per-field re-speak)
 * @returns {Record<string, { value: unknown, confidence: number, corrected?: boolean }>}
 */
export function extractAll(transcript, template, opts = {}) {
  assertTemplate(template);
  const raw = normalize(transcript);
  const out = {};
  if (!raw) return out;
  const t = fold(raw);
  const fieldOpts = { ...opts, fromDevanagari: /[ऀ-ॿ]/.test(String(transcript)) };
  for (const field of template.fields) {
    if (opts.onlyKeys && !opts.onlyKeys.includes(field.key)) continue;
    const result = EXTRACTORS[field.type](field, t, fieldOpts, raw);
    if (result && result.value !== null && result.value !== undefined && result.value !== '') out[field.key] = result;
  }
  return out;
}
