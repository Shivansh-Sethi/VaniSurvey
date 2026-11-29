
import { extractAll } from './extractor.js';
import { isEmpty } from '../lib/html.js';
import { activeFields, passesConstraint } from './relevance.js';

export const LOW_CONFIDENCE = 0.7;
const AGENT_TIMEOUT_MS = 8000;
const MAX_ROUNDS = 2;

/**
 * Local completeness / confidence / consistency check - runs before any agent call.
 * @returns {{ missing: object[], low: object[], issues: string[] }}
 */
export function checkRecord(record, template) {
  const missing = [];
  const low = [];
  const flagged = new Set();
  const issues = [];
  const flagFields = (...keys) => keys.forEach((key) => {
    const field = template.fields.find((item) => item.key === key);
    if (field) flagged.add(field);
  });
  for (const f of activeFields(template, record.values)) {
    const v = record.values[f.key];
    if (isEmpty(v)) {
      missing.push(f);
      continue;
    }
    const meta = record.meta?.[f.key];
    if ((meta?.confidence ?? 1) < LOW_CONFIDENCE) {
      low.push(f);
      flagged.add(f);
    }
    if (meta?.needsTranslation) flagged.add(f);
    if (f.constraint) {
      if (!passesConstraint(template, f, v, record.values)) {
        issues.push(`${f.label}: ${f.constraintMessage || `answer ${v} breaks the form rule`}.`);
        flagged.add(f);
      }
    } else if (f.type === 'number' && (v < f.min || v > f.max)) {
      issues.push(`${f.label} = ${v} looks out of range (${f.min}–${f.max}).`);
      flagged.add(f);
    }
  }
  const v = record.values;
  if (v.primary_occupation === 'Unemployed' && v.monthly_income_bracket === '> ₹25,000') {
    issues.push('Unemployed but income > ₹25,000 - please confirm.');
    flagFields('primary_occupation', 'monthly_income_bracket');
  }
  if (v.pregnancy_status && v.pregnancy_status !== 'Pregnant' && v.months_pregnant > 0) {
    issues.push('Months pregnant given but status is not Pregnant - please confirm.');
    flagFields('pregnancy_status', 'months_pregnant');
  }
  return { missing, low, flagged: [...flagged], issues };
}

/** Checks an agent/extractor response: optional `issues` array and `values` keyed only by template field keys. */
export function isValidAgentResponse(body, template) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  if (body.issues !== undefined && !Array.isArray(body.issues)) return false;
  if (body.values === undefined) return true;
  if (typeof body.values !== 'object' || Array.isArray(body.values)) return false;
  const keys = new Set(template.fields.map((f) => f.key));
  return Object.keys(body.values).every((k) => keys.has(k));
}

async function callRemoteAgent({ endpoint, fetchImpl, record, template, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        schema: activeFields(template, record.values).map(({ key, label, type, options, buckets }) => ({
          key, label, type, options: options ? Object.keys(options) : buckets?.map((b) => b[1]),
        })),
        transcript: record.transcript,
        values: record.values,
      }),
    });
    if (!res.ok) throw new Error(`agent responded ${res.status}`);
    const body = await res.json();
    if (!isValidAgentResponse(body, template)) throw new Error('agent response failed schema validation');
    const values = Object.fromEntries(
      Object.entries(body.values || {}).map(([k, v]) => [k, v && typeof v === 'object' ? v : { value: v, confidence: 0.75 }]),
    );
    return { source: 'llm', values, issues: (body.issues || []).map(String) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Second-opinion verification for missing fields. Uses the configured LLM endpoint when online,
 * and falls back to the on-device relaxed extractor on any failure so the worker is never blocked.
 */
export async function verifyWithAgent({ record, template, endpoint, online, fetchImpl = globalThis.fetch, logger, timeoutMs = AGENT_TIMEOUT_MS }) {
  if (endpoint && online && fetchImpl) {
    try {
      return await callRemoteAgent({ endpoint, fetchImpl, record, template, timeoutMs });
    } catch (err) {
      logger?.warn('verify.agent_failed', { recordId: record.record_id, error: err });
    }
  }
  const missingKeys = activeFields(template, record.values).filter((f) => isEmpty(record.values[f.key])).map((f) => f.key);
  const values = missingKeys.length ? extractAll(record.transcript, template, { relaxed: !template.noGuessing, onlyKeys: missingKeys }) : {};
  return { source: 'local', values, issues: [] };
}

/**
 * Runs up to MAX_ROUNDS of agent verification while the local check still reports gaps.
 * Only fills empty fields - never overwrites what was heard or typed.
 * @returns {Promise<{ values: object, meta: object, issues: string[] }>} new values/meta to merge
 */
export async function runVerificationLoop({ record, template, verify }) {
  const values = { ...record.values };
  const meta = { ...record.meta };
  const issues = [];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const check = checkRecord({ ...record, values, meta }, template);
    if (!check.missing.length && !check.low.length) break;
    const result = await verify({ ...record, values, meta });
    let filled = 0;
    for (const [key, r] of Object.entries(result.values)) {
      if (!isEmpty(values[key]) || isEmpty(r?.value)) continue;
      values[key] = r.value;
      meta[key] = { confidence: r.confidence ?? 0.6, source: result.source };
      filled++;
    }
    issues.push(...result.issues);
    if (!filled) break;
  }
  return { values, meta, issues };
}

/** Builds the bilingual feedback shown after extraction. */
export function buildFeedback({ check, corrections = [] }) {
  const messages = [];
  const unclear = [...check.missing, ...check.low];
  if (unclear.length) {
    const top = unclear.slice(0, 3);
    messages.push({
      kind: 'warn',
      en: `Didn't catch the ${top.map((f) => f.short).join(' or ')} clearly. Re-speak or type the missing fields.`,
      hi: `${top.map((f) => f.hi).join(' / ')} साफ़ सुनाई नहीं दिया - दोबारा बोलें या लिखें।`,
    });
  } else {
    messages.push({ kind: 'ok', en: 'All answers captured and saved locally.', hi: 'सभी जवाब मिल गए, फ़ोन में सेव हैं।' });
  }
  for (const { field, value } of corrections) {
    messages.push({ kind: 'ok', en: `Self-correction heard: ${field.label} updated to ${value}.`, hi: `सुधार सुना गया: ${field.hi} = ${value}।` });
  }
  for (const issue of check.issues) messages.push({ kind: 'warn', en: issue });
  return messages;
}
