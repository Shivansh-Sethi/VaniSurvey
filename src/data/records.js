
import { STORES } from './db.js';
import { getTemplate } from '../config/templates.js';
import { ValidationError } from '../lib/errors.js';
import { AUDIT_TYPES, auditEntry } from '../core/audit.js';

export const SYNC_STATUS = Object.freeze({
  draft: 'Draft - Saved Locally',
  queued: 'Queued Offline',
  synced: 'Synced',
});

export const todayString = (now = new Date()) => now.toISOString().slice(0, 10);

/** Builds a new empty draft record with its first audit entry. Pure. */
export function newDraft({ recordId, templateId, enumeratorId = 'unassigned', now = Date.now }) {
  if (!recordId) throw new ValidationError('recordId is required');
  return {
    enumerator_id: enumeratorId,
    audit: [auditEntry({ type: AUDIT_TYPES.created, at: now, actor: enumeratorId })],
    record_id: recordId,
    survey_template_id: getTemplate(templateId).id,
    sync_status: SYNC_STATUS.draft,
    consent: false,
    values: {},
    meta: {},
    transcript: '',
    date: todayString(new Date(now)),
    created_at: now,
    updated_at: now,
  };
}

/**
 * Reduces a synced record to the minimum shown on the dashboard so transcripts and answers
 * do not keep occupying storage on low-RAM phones.
 */
export function toSyncedSummary(record, { now = Date.now(), conflictNote = '' } = {}) {
  const firstField = getTemplate(record.survey_template_id).fields[0]?.key;
  return {
    record_id: record.record_id,
    survey_template_id: record.survey_template_id,
    enumerator_id: record.enumerator_id,
    sync_status: SYNC_STATUS.synced,
    date: record.date,
    title: record.values?.[firstField] || '',
    completed_at: record.completed_at,
    synced_at: now,
    conflict_note: conflictNote,
  };
}

/**
 * Persistence for survey records and the offline queue.
 * @param {import('./db.js').KeyValueStore} store
 */
export function createRecordRepository(store, { clock = () => Date.now() } = {}) {
  return {
    get: (id) => store.get(STORES.records, id),
    async saveDraft(record) {
      if (!record?.record_id) throw new ValidationError('record_id is required to save');
      const saved = { ...record, updated_at: clock() };
      await store.put(STORES.records, saved);
      return saved;
    },
    /** Marks the record complete and appends it to the persistent offline queue. */
    async enqueue(record) {
      const queued = { ...record, sync_status: SYNC_STATUS.queued, completed_at: clock(), updated_at: clock() };
      await store.put(STORES.records, queued);
      await store.put(STORES.queue, { record_id: record.record_id, queued_at: clock(), attempts: 0 });
      return queued;
    },
    listQueue: () => store.getAll(STORES.queue),
    updateQueueItem: (item) => store.put(STORES.queue, item),
    async markSynced(record, conflictNote = '') {
      const summary = toSyncedSummary(record, { now: clock(), conflictNote });
      await store.put(STORES.records, summary);
      await store.delete(STORES.queue, record.record_id);
      return summary;
    },
    async dashboard(date = todayString(new Date(clock()))) {
      const all = await store.getAll(STORES.records);
      const drafts = all.filter((r) => r.sync_status === SYNC_STATUS.draft);
      const today = all
        .filter((r) => r.date === date && r.sync_status !== SYNC_STATUS.draft)
        .sort((a, b) => (b.completed_at || b.synced_at || 0) - (a.completed_at || a.synced_at || 0));
      return { today, drafts };
    },
  };
}
