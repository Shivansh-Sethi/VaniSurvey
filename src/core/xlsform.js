// Generated with qStack
import { compileExpression } from './expressions.js';
import { readXlsx } from './xlsx.js';
import { ValidationError } from '../lib/errors.js';
import { fold } from './normalize.js';
import { transliterate } from './transliterate.js';

export const IMPORT_LIMITS = Object.freeze({ maxQuestions: 100, maxChoicesPerList: 60 });
const SKIP_TYPES = new Set(['note', 'calculate', 'start', 'end', 'today', 'deviceid', 'subscriberid', 'simserial', 'phonenumber', 'username', 'email', 'audit', 'hidden', 'acknowledge']);
const UNSUPPORTED_TYPES = new Set(['date', 'time', 'datetime', 'geopoint', 'geotrace', 'geoshape', 'image', 'audio', 'video', 'file', 'barcode', 'range', 'rank']);
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
// Bare answer words match almost any sentence, so they are only used when re-speaking a single answer.
const GENERIC_ANSWERS = { yes: ['haan', 'han', 'ji haan', 'yes', 'ha'], no: ['nahi', 'nahin', 'na', 'no', 'ji nahi'] };
const GENERIC_WORDS = new Set([...GENERIC_ANSWERS.yes, ...GENERIC_ANSWERS.no, 'naheen', 'ji']);
const CUE_STOPWORDS = new Set([
  'how', 'many', 'much', 'number', 'of', 'the', 'in', 'your', 'you', 'what', 'is', 'are', 'do', 'does', 'total', 'a', 'an',
  'have', 'has', 'there', 'household', 'family', 'this', 'per',
]);

class FormError extends ValidationError {
  constructor(message) {
    super(message, { userMessage: message });
  }
}

const clean = (v) => String(v ?? '').trim();
const splitList = (v) => clean(v).split(/[,;|]/).map((s) => s.trim().toLowerCase()).filter(Boolean);

/** Turns sheet rows (first row = headers) into objects keyed by lower-cased header. */
export function rowToObjects(rows = []) {
  const [head = [], ...body] = rows;
  const keys = head.map((h) => clean(h).toLowerCase());
  return body
    .map((r) => Object.fromEntries(keys.map((k, i) => [k, clean(r[i])]).filter(([k]) => k)))
    .filter((o) => Object.values(o).some(Boolean));
}

function labelColumns(sample) {
  const keys = Object.keys(sample || {});
  const hindi = keys.find((k) => /^label::hindi(?:\s*\(\w+\))?$/i.test(k) || /^label::\w+\(hi\)$/i.test(k));
  const english = keys.find((k) => k === 'label') || keys.find((k) => /^label::\w*english /i.test(k) || /^label::\w+\(en\)$/i.test(k)) || keys.find((k) => k.startsWith('label'));
  return { english, hindi };
}

function rangeFromConstraint(src) {
  const min = src.match(/\.>=?\s*(-?\d+(?:\.\d+)?)/);
  const max = src.match(/\.<=?\s*(-?\d+(?:\.\d+)?)/);
  return { min: min ? Number(min[1]) : 0, max: max ? Number(max[1]) : 9999 };
}

function deriveCues(...labels) {
  const words = labels.flatMap((l) => transliterate(l).toLowerCase().split(/[^a-z]+/));
  return [...new Set(words.filter((w) => w.length > 2 && !CUE_STOPWORDS.has(w)).map(fold))];
}

const slug = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);

/**
 * Converts parsed XLSForm sheets into a template.
 * @param {{ survey: object[], choices?: object[], settings?: object[] }} form rows as objects
 * @returns {{ template: object, warnings: string[] }}
 * @throws {ValidationError} when the form cannot be used at all
 */
export function convertXlsForm({ survey = [], choices = [], settings = [] }, { now = Date.now() } = {}) {
  if (!survey.length) throw new FormError('The "survey" sheet is missing or empty.');
  const warnings = [];
  const surveyCols = labelColumns(survey[0]);
  const choiceCols = labelColumns(choices[0]);
  const lists = {};
  for (const c of choices) {
    const list = c.list_name || c['list name'];
    if (!list || !c.name) continue;
    lists[list] ||= [];
    if (lists[list].length >= IMPORT_LIMITS.maxChoicesPerList) continue;
    lists[list].push({
      name: c.name,
      label: c[choiceCols.english] || c.name,
      hi: c[choiceCols.hindi] || '',
      synonyms: splitList(c['vani::synonyms']),
    });
  }

  const fields = [];
  const groupRelevance = [];
  const keys = new Set();
  survey.forEach((row, idx) => {
    const line = idx + 2;
    const [type, arg] = clean(row.type).split(/\s+/);
    const kind = (type || '').toLowerCase();
    if (!kind) return;
    if (kind === 'begin_group' || kind === 'begin group') {
      groupRelevance.push(row.relevant || '');
      return;
    }
    if (kind === 'end_group' || kind === 'end group') {
      groupRelevance.pop();
      return;
    }
    if (kind === 'begin_repeat' || kind === 'begin repeat') {
      warnings.push(`Row ${line}: repeat groups are not supported yet; their questions are asked once.`);
      groupRelevance.push(row.relevant || '');
      return;
    }
    if (kind === 'end_repeat' || kind === 'end repeat') {
      groupRelevance.pop();
      return;
    }
    if (SKIP_TYPES.has(kind)) return;
    if (UNSUPPORTED_TYPES.has(kind)) {
      warnings.push(`Row ${line}: "${row.name}" (${kind}) is not supported by voice capture and was skipped.`);
      return;
    }
    const key = row.name;
    if (!NAME_RE.test(key || '')) throw new FormError(`Row ${line}: question name "${key || ''}" is missing or invalid.`);
    if (keys.has(key)) throw new FormError(`Row ${line}: duplicate question name "${key}".`);
    if (fields.length >= IMPORT_LIMITS.maxQuestions) throw new FormError(`Forms are limited to ${IMPORT_LIMITS.maxQuestions} questions.`);

    const label = row[surveyCols.english] || key;
    const hiLabel = row[surveyCols.hindi] || '';
    const field = {
      key,
      label,
      short: label.replace(/[?:].*/, '').toLowerCase().slice(0, 40),
      hi: hiLabel || label,
      ask: { en: label, hi: hiLabel || label },
      required: /^(yes|true|1)$/i.test(row.required || ''),
    };

    if (kind === 'integer' || kind === 'decimal') {
      field.type = 'number';
      const cues = splitList(row['vani::cues']);
      field.cues = (cues.length ? cues : deriveCues(label, hiLabel)).join('|') || 'number';
      Object.assign(field, rangeFromConstraint(row.constraint || ''));
    } else if (kind === 'select_one' || kind === 'select_multiple' || kind === 'select_one_from_file') {
      if (kind !== 'select_one') warnings.push(`Row ${line}: "${key}" is (${kind}) imported as a single choice.`);
      const list = lists[arg];
      if (!list?.length) throw new FormError(`Row ${line}: choice list "${arg || ''}" for "${key}" was not found on the "choices" sheet.`);
      field.type = 'enum';
      field.options = {};
      field.choiceNames = {};
      for (const ch of list) {
        const syn = new Set([ch.label.toLowerCase(), ch.name.replace(/[_-]+/g, ' ').toLowerCase(), ...ch.synonyms]);
        if (ch.hi) syn.add(transliterate(ch.hi).toLowerCase());
        field.options[ch.label] = [...syn].filter((x) => x.length > 1 && !GENERIC_WORDS.has(x));
        field.choiceNames[ch.label] = ch.name;
        const generic = GENERIC_ANSWERS[ch.name.toLowerCase()] || GENERIC_ANSWERS[ch.label.toLowerCase()];
        if (generic) (field.answerWords ||= {})[ch.label] = generic;
      }
    } else if (kind === 'text') {
      const keywords = splitList(row['vani::keywords']);
      if (/name/i.test(key) && !keywords.length) field.type = 'text';
      else Object.assign(field, { type: 'summary', keywords, none: [] });
    } else {
      warnings.push(`Row ${line}: unknown type "${kind}" for "${key}" was skipped.`);
      return;
    }

    const rules = [...groupRelevance.filter(Boolean), row.relevant].filter(Boolean);
    if (rules.length) field.relevant = rules.length > 1 ? rules.map((r) => `(${r})`).join(' and ') : rules[0];
    if (row.constraint) field.constraint = row.constraint;
    if (row.constraint_message || row['constraint_message::english']) field.constraintMessage = row.constraint_message || row['constraint_message::english'];
    fields.push(field);
    keys.add(key);
  });

  if (!fields.length) throw new FormError('The form has no questions VaniSurvey can ask.');

  for (const f of fields) {
    for (const prop of ['relevant', 'constraint']) {
      if (!f[prop]) continue;
      try {
        const { refs } = compileExpression(f[prop]);
        const unknown = refs.filter((r) => !keys.has(r));
        if (unknown.length) {
          warnings.push(`"${f.key}": ${prop} refers to unknown question ${unknown.map((u) => `\${${u}}`).join(', ')}; rule ignored.`);
          delete f[prop];
        }
      } catch (err) {
        warnings.push(`"${f.key}": ${prop} "${f[prop]}" could not be understood (${err.message}); rule ignored.`);
        delete f[prop];
      }
    }
  }

  const s = settings[0] || {};
  const formId = slug(s.form_id || s.form_title || 'imported_form') || 'imported_form';
  const title = s.form_title || formId.replace(/_/g, ' ');
  const prefix = clean(s['vani::prefix']).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) || formId.split('_').map((w) => w[0]).join('').toUpperCase().slice(0, 4) || 'FORM';
  const template = {
    id: `x_${formId}`,
    name: title,
    hi: s['form_title:hindi'] || title,
    prefix,
    version: clean(s.version) || '1',
    imported: true,
    importedAt: now,
    fields,
    sample: s['vani::sample'] ? [{ en: 'Sample from form', hi: s['vani::sample'] }] : [],
  };
  return { template, warnings };
}

/**
 * Reads an uploaded form .xlsx (XLSForm workbook) or .json ({ survey, choices, settings } arrays of raw objects).
 * @param {{ name: string, bytes: Uint8Array }} file
 */
export async function importFormFile({ name, bytes }, opts) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.json')) {
    let data;
    try {
      data = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new FormError('The JSON file is not valid JSON.');
    }
    if (!data || !Array.isArray(data.survey)) throw new FormError('JSON forms need a "survey" array (and usually "choices").');
    const lowerKeys = (rows) => (Array.isArray(rows) ? rows.map((r) => Object.fromEntries(Object.entries(r || {}).map(([k, v]) => [k.toLowerCase(), clean(v)]))) : []);
    return convertXlsForm({ survey: lowerKeys(data.survey), choices: lowerKeys(data.choices), settings: lowerKeys(data.settings) }, opts);
  }
  if (!lower.endsWith('.xlsx')) throw new FormError('Upload an XLSForm as .xlsx or .json.');
  const sheets = await readXlsx(bytes);
  return convertXlsForm({ survey: rowToObjects(sheets.survey), choices: rowToObjects(sheets.choices), settings: rowToObjects(sheets.settings) }, opts);
}

/** Example XLSForm with income-driven follow-ups, used for the "Download example form" button and tests. */
export const EXAMPLE_FORM = Object.freeze({
  survey: [
    ['type', 'name', 'label', 'label::Hindi', 'relevant', 'constraint', 'constraint_message', 'required', 'vani::cues'],
    ['text', 'respondent_name', 'What is your name?', 'आपका नाम क्या है?', '', '', '', 'yes', ''],
    ['integer', 'household_size', 'How many people live in the household?', 'घर में कितने लोग रहते हैं?', '', '. >= 1 and . <= 30', 'Must be between 1 and 30', 'yes', 'log|members|people|sadasya'],
    ['select_one income_band', 'monthly_income', 'What is the monthly household income?', 'घर की महीने की कमाई कितनी है?', '', '', '', 'yes', ''],
    ['select_one shg', 'shg_member', 'Is any woman in the household a self-help group member?', 'क्या घर की कोई महिला स्वयं सहायता समूह की सदस्य हैं?', "${monthly_income} = 'low' and ${shg_member} = 'no'", '', '', '', ''],
    ['select_one loan', 'needs_loan', 'Do you need a small loan for work or business?', 'क्या आपको काम या धंधे के लिए छोटे कर्ज की ज़रूरत है?', "${monthly_income} = 'low' and ${shg_member} = 'no'", '', '', '', ''],
    ['select_one insurance', 'has_insurance', 'Does the household have health insurance?', 'क्या घर का स्वास्थ्य बीमा है?', "${monthly_income} = 'mid' or ${monthly_income} = 'high'", '', '', '', ''],
    ['integer', 'earning_members', 'How many members earn an income?', 'घर में कितने लोग कमाते हैं?', "${monthly_income} != 'low'", '. >= 0 and . <= 30', '', '', 'kamane|kamate|earning|earn'],
  ],
  choices: [
    ['list_name', 'name', 'label', 'label::Hindi', 'vani::synonyms'],
    ['income_band', 'low', 'Below ₹10,000', '₹10,000 से कम', 'das hazaar se kam;bahut kam;kam kamai;5000;8000'],
    ['income_band', 'mid', '₹10,000–₹25,000', '₹10,000 से ₹25,000', 'pandrah hazaar;bees hazaar;15000;20000'],
    ['income_band', 'high', 'Above ₹25,000', '₹25,000 से ज़्यादा', 'pachees hazaar se zyada;tees hazaar;30000'],
    ['shg', 'yes', 'Yes', 'हाँ', 'group ki member hoon;samuh ki sadasya;samuh mein hoon;shg member hoon'],
    ['shg', 'no', 'No', 'नहीं', 'member nahi;sadasya nahi;samuh mein nahi'],
    ['loan', 'yes', 'Yes', 'हाँ', 'loan chahiye;karz chahiye;loan ki zarurat;udhar chahiye'],
    ['loan', 'no', 'No', 'नहीं', 'loan nahi chahiye;karz nahi chahiye;zarurat nahi'],
    ['insurance', 'yes', 'Yes', 'हाँ', 'bima hai;insurance hai;ayushman card hai'],
    ['insurance', 'no', 'No', 'नहीं', 'bima nahi;insurance nahi;koi bima nahi'],
  ],
  settings: [
    ['form_title', 'form_id', 'version', 'vani::prefix', 'vani::sample'],
    ['Livelihood & Inclusion Survey', 'livelihood_inclusion', '2026.11', 'LIV',
     'Mera naam Geeta Kumari hai. Ghar mein chaar log hain. Kamai das hazaar se kam hai. Self help group ki member nahi hoon. Haan, chhota loan chahiye silai ke kaam ke liye.'],
  ],
});