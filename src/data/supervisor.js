
import { STORES } from './db.js';
import { SAMPLES, TEMPLATES, optionLabels } from '../config/templates.js';
import { extractAll } from '../core/extractor.js';
import { AUDIT_TYPES, appendAudit, auditEntry } from '../core/audit.js';
import { SYNC_STATUS } from './records.js';
import { ValidationError } from '../lib/errors.js';

/**
 * Read access to synced household records for supervisors. In the prototype this reads the simulated
 * 'server' table; in production it would call the backend's supervisor API (with auth).
 */
export function createSupervisorSource(store) {
  return {
    list: () => store.getAll(STORES.server),
    get: (id) => store.get(STORES.server, id),
    loadDemo: (opts) => loadDemoData(store, opts),
    seedDemoRecords: (records) => seedMissingDemoRecords(store, records),
  };
}

/** Deterministic PRNG so demo data is reproducible. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_ENUMERATORS = ['ASHA-0423 Sunita', 'ANM-0117 Rekha', 'ENUM-0350 Arjun', 'ENUM-0412 Farah'];

/**
 * Generates clearly fake records used to populate a new-device dashboard and supervisor walkthrough.
 * Contains no real respondent data.
 */
export function generateDemoRecords({ now = Date.now, days = 7, count = 42, seed = 7 } = {}) {
  const rand = mulberry32(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const records = [];
  for (let i = 0; i < count; i++) {
    const template = pick(TEMPLATES);
    const enumerator = pick(DEMO_ENUMERATORS);
    const [, transcript] = pick(SAMPLES[template.id]);
    const extracted = extractAll(transcript, template);
    const daysAgo = Math.floor(rand() * days);
    const dayStart = Math.floor(now / 86_400_000) * 86_400_000 - daysAgo * 86_400_000;
    const completedAt = dayStart + Math.floor(rand() * (daysAgo === 0 ? Math.max(now - dayStart, 1) : 86_400_000));
    const durationMs = rand() < 0.1 ? 20_000 + rand() * 30_000 : 150_000 + rand() * 420_000;
    const createdAt = completedAt - durationMs;
    const values = {};
    const meta = {};
    let audit = [auditEntry({ type: AUDIT_TYPES.created, at: createdAt, actor: enumerator })];
    audit = appendAudit(audit, [auditEntry({ type: AUDIT_TYPES.consent, at: createdAt + 5000, actor: enumerator, meta: 'granted' })]);
    let t = createdAt + 60_000;
    for (const f of template.fields) {
      const r = extracted[f.key];
      if (!r || rand() < 0.08) continue; // simulate answers that were never captured
      values[f.key] = r.value;
      meta[f.key] = { confidence: r.confidence, source: 'voice', corrected: Boolean(r.corrected) };
      audit = appendAudit(audit, [auditEntry({ type: AUDIT_TYPES.fieldChanged, at: t += 2000, actor: enumerator, field: f.key, to: r.value, source: 'voice' })]);
    }
    const overrideBias = enumerator.startsWith('ENUM-0350') ? 0.35 : 0.06;
    for (const f of template.fields) {
      if (values[f.key] === undefined || rand() > overrideBias) continue;
      const from = values[f.key];
      const options = optionLabels(f).filter((o) => o !== from);
      const to = f.type === 'number' ? Number(from) + 1 : options.length ? pick(options) : from;
      if (to === from) continue;
      values[f.key] = to;
      meta[f.key] = { confidence: 1, source: 'typed' };
      audit = appendAudit(audit, [auditEntry({ type: AUDIT_TYPES.fieldChanged, at: t += 40_000, actor: enumerator, field: f.key, from, to, source: 'typed' })]);
    }
    audit = appendAudit(audit, [
      auditEntry({ type: AUDIT_TYPES.completed, at: completedAt, actor: enumerator }),
      auditEntry({ type: AUDIT_TYPES.submitted, at: completedAt + 1000, actor: enumerator }),
    ]);
    records.push({
      record_id: `DEMO-${String(i + 1).padStart(3, '0')}`,
      survey_template_id: template.id,
      enumerator_id: enumerator,
      sync_status: 'Synced',
      date: new Date(completedAt).toISOString().slice(0, 10),
      consent_flag: true,
      values,
      meta,
      transcript: '',
      audit,
      created_at: createdAt,
      completed_at: completedAt,
      server_received_at: completedAt + 1000,
      demo: true,
    });
  }
  return records;
}

export function generateDemoDraft({ recordId = 'DEMO-DRAFT-001', enumeratorId = 'DEMO-ENUM Sample Enumerator', now = Date.now() } = {}) {
  const template = TEMPLATES[0];
  const [, transcript] = SAMPLES[template.id][0];
  const extracted = extractAll(transcript, template);
  const createdAt = now - 4 * 60 * 60 * 1000;
  const values = {};
  const meta = {};
  let audit = [
    auditEntry({ type: AUDIT_TYPES.created, at: createdAt, actor: enumeratorId }),
    auditEntry({ type: AUDIT_TYPES.consent, at: createdAt + 5000, actor: enumeratorId, note: 'sample consent granted' }),
  ];
  let answered = 0;
  for (const field of template.fields) {
    const result = extracted[field.key];
    if (!result || answered >= 3) continue;
    values[field.key] = result.value;
    meta[field.key] = { confidence: result.confidence, source: 'voice', corrected: Boolean(result.corrected) };
    audit = appendAudit(audit, [auditEntry({
      type: AUDIT_TYPES.fieldChanged,
      at: createdAt + 60_000 + answered * 1000,
      actor: enumeratorId,
      field: field.key,
      to: result.value,
      source: 'voice',
    })]);
    answered++;
  }
  return {
    record_id: recordId,
    survey_template_id: template.id,
    enumerator_id: enumeratorId,
    sync_status: SYNC_STATUS.draft,
    consent: true,
    consent_at: createdAt + 5000,
    date: new Date(now).toISOString().slice(0, 10),
    transcript,
    values,
    meta,
    audit,
    created_at: createdAt,
    updated_at: now - 10 * 60 * 1000,
    demo: true,
  };
}

export async function seedMissingDemoRecords(store, records) {
  if (!Array.isArray(records) || records.some((record) => !record?.record_id || !record.demo)) {
    throw new ValidationError('invalid demo records');
  }
  const existingIds = new Set((await store.getAll(STORES.server)).map((record) => record.record_id));
  let added = 0;
  for (const record of records) {
    if (existingIds.has(record.record_id)) continue;
    await store.put(STORES.server, record);
    existingIds.add(record.record_id);
    added++;
  }
  return added;
}

export async function loadDemoData(store, opts) {
  const records = generateDemoRecords(opts);
  for (const r of records) await store.put(STORES.server, r);
  return records.length;
}
