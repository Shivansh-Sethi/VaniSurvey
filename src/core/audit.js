
export const AUDIT_TYPES = Object.freeze({
  created: 'created',
  consent: 'consent',
  fieldChanged: 'field_changed',
  extracted: 'extracted',
  completed: 'completed',
  submitted: 'submitted',
  correctionStarted: 'correction_started',
  conflictResolved: 'conflict_resolved',
});

export const AUDIT_SOURCES = Object.freeze(['voice', 'typed', 're-spoken', 'llm', 'local', 'server', 'rule']);

/** Hard cap so a long editing session cannot exhaust storage on low-RAM phones. */
export const MAX_AUDIT_ENTRIES = 400;
/** Consecutive keystrokes on one field by one person within this window collapse into a single entry. */
export const COALESCE_WINDOW_MS = 30_000;

/**
 * Builds one audit entry. Values are stored on the record (data), never logged.
 * @param {{ type: string, at: number, actor: string, field?: string, from?: unknown, to?: unknown, source?: string, note?: string }} e
 */
export function auditEntry({ type, at, actor, field, from, to, source, note }) {
  const entry = { type, at, actor: actor || 'unassigned' };
  if (field !== undefined) entry.field = field;
  if (from !== undefined) entry.from = from;
  if (to !== undefined) entry.to = to;
  if (source) entry.source = source;
  if (note) entry.note = note;
  return entry;
}

const sameValue = (a, b) => (a ?? '') === (b ?? '');

/**
 * Returns a new audit list with the entries appended. Rapid edits to the same field are merged
 * (keeping the original "from") and edits that end where they started are dropped. Pure.
 */
export function appendAudit(audit = [], entries = []) {
  const out = [...audit];
  for (const e of entries) {
    const last = out[out.length - 1];
    const mergeable = last && e.type === AUDIT_TYPES.fieldChanged && last.type === AUDIT_TYPES.fieldChanged
      && last.field === e.field && last.source === e.source && last.actor === e.actor && e.at - last.at < COALESCE_WINDOW_MS;
    if (mergeable) {
      const merged = { ...last, to: e.to, at: e.at };
      out.pop();
      if (!sameValue(merged.from, merged.to)) out.push(merged);
    } else if (e.type !== AUDIT_TYPES.fieldChanged || !sameValue(e.from, e.to)) {
      out.push(e);
    }
  }
  return out.length > MAX_AUDIT_ENTRIES ? [out[0], ...out.slice(out.length - MAX_AUDIT_ENTRIES + 1)] : out;
}

/** Produces field_changed entries for every key whose value differs between two value maps. Pure. */
export function diffValues(before, after, { at, actor, source, notes = {} }) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const entries = [];
  for (const field of keys) {
    const from = before?.[field];
    const to = after?.[field];
    if (!sameValue(from, to)) entries.push(auditEntry({ type: AUDIT_TYPES.fieldChanged, at, actor, field, from, to, source, note: notes[field] }));
  }
  return entries;
}

/** Field change history for one question, oldest first. */
export function fieldHistory(audit = [], field) {
  return audit.filter((e) => e.type === AUDIT_TYPES.fieldChanged && e.field === field);
}

/**
 * Counts how answers were produced. A "manual edit" is a typed change that replaced a value
 * captured by voice or the verifier - the signal supervisors use to judge extraction quality.
 */
export function summarizeAudit(audit = []) {
  const bySource = {};
  let manualOverrides = 0;
  const lastSource = {};
  for (const e of audit) {
    if (e.type !== AUDIT_TYPES.fieldChanged) continue;
    bySource[e.source] = (bySource[e.source] || 0) + 1;
    if (e.source === 'typed' && ['voice', 'llm', 'local', 're-spoken'].includes(lastSource[e.field])) manualOverrides++;
    lastSource[e.field] = e.source;
  }
  const changes = Object.values(bySource).reduce((a, b) => a + b, 0);
  return { changes, bySource, manualOverrides, conflicts: audit.filter((e) => e.type === AUDIT_TYPES.conflictResolved).length };
}

const TYPE_LABELS = {
  created: 'Survey started',
  consent: 'Consent',
  field_changed: 'Answer changed',
  extracted: 'Answers extracted from conversation',
  completed: 'Household completed',
  submitted: 'Sent to server',
  correction_started: 'Returned for correction',
  conflict_resolved: 'Sync conflict resolved',
};
const SOURCE_LABELS = { voice: 'voice', typed: 'typed', 're-spoken': 're-spoken', llm: 'LLM verifier', local: 'on-device verifier', server: 'server', rule: 'form rule' };

/** Human-readable description of an entry, e.g. "Answer changed (typed)". */
export function describeEntry(e) {
  const base = TYPE_LABELS[e.type] || e.type;
  return e.source ? `${base} (${SOURCE_LABELS[e.source] || e.source})` : base;
}