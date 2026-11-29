import { isValidAgentResponse } from './verifier.js';

const EXTRACT_TIMEOUT_MS = 30000; // Sarvam's large model can take tens of seconds on a long transcript
const REMOTE_CONFIDENCE = 0.75;

/** Serialises template fields for POST /api/extract (backend/app/api/schemas.py ExtractRequest). */
export function fieldsForBackend(template) {
  return template.fields.map(({ key, label, type, options, buckets, min, max }) => {
    const f = { key, label, type };
    if (options) f.options = options;
    if (buckets) f.buckets = buckets.map((b) => b[1]);
    if (Number.isFinite(min)) f.min = min;
    if (Number.isFinite(max)) f.max = max;
    return f;
  });
}

/**
 * Extracts every template field from the transcript with the Sarvam backend.
 * Throws on network failure, timeout, a non-2xx status or a malformed response, so the caller can fall back
 * to the on-device extractor.
 * @returns {Promise<{ found: Record<string, { value: unknown, confidence: number }>, issues: string[] }>}
 *   `found` has the same shape as extractAll() output.
 */
export async function extractRemote({ endpoint, transcript, template, fetchImpl, timeoutMs = EXTRACT_TIMEOUT_MS }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ transcript, fields: fieldsForBackend(template) }),
    });
    if (!res.ok) throw new Error(`extractor responded ${res.status}`);
    const body = await res.json();
    if (!isValidAgentResponse(body, template)) throw new Error('extractor response failed schema validation');
    const found = {};
    for (const [key, r] of Object.entries(body.values || {})) {
      const entry = r && typeof r === 'object' ? r : { value: r };
      if (entry.value === null || entry.value === undefined || entry.value === '') continue;
      found[key] = { value: entry.value, confidence: Number.isFinite(entry.confidence) ? entry.confidence : REMOTE_CONFIDENCE };
    }
    return { found, issues: (body.issues || []).map(String) };
  } finally {
    clearTimeout(timer);
  }
}
