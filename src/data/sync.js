
import { getTemplate } from '../config/templates.js';
import { STORES } from './db.js';
import { SYNC_STATUS } from './records.js';
import { AUDIT_TYPES, appendAudit, auditEntry } from '../core/audit.js';
import { TransportError } from '../lib/errors.js';
import { isEmpty } from '../lib/html.js';

const MAX_ATTEMPTS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Field-level conflict resolution: the enumerator's verified local values win; fields only the server has are kept. Pure.
 * @returns {{ merged: object, conflicts: Array<{ key: string, label: string, server: unknown, local: unknown }> }}
 */
export function resolveConflict(local, server) {
  const template = getTemplate(local.survey_template_id);
  const merged = { ...server.values };
  const conflicts = [];
  for (const f of template.fields) {
    const l = local.values[f.key];
    const s = server.values?.[f.key];
    if (!isEmpty(l)) {
      if (!isEmpty(s) && s !== l) conflicts.push({ key: f.key, label: f.label, server: s, local: l });
      merged[f.key] = l;
    }
  }
  return { merged, conflicts };
}

/**
 * Simulated server transport for the prototype. When given a store it persists accepted records into
 * the 'server' table, which the supervisor dashboard reads. Replace with a real HTTPS client in production.
 * push(record) -> { status: 'ok' } | { status: 'conflict', server }; push(record, { resolve: true }) always accepts.
 */
export function createSimulatedTransport({ store, random = Math.random, latencyMs = 400, conflictRate = 0.2, failureRate = 0.6, clock = Date.now } = {}) {
  const accept = async (record) => {
    if (store) await store.put(STORES.server, { ...record, sync_status: SYNC_STATUS.synced, server_received_at: clock() });
    return { status: 'ok' };
  };
  return {
    async push(record, { resolve = false } = {}) {
      if (latencyMs) await sleep(latencyMs);
      if (random() < failureRate) throw new TransportError('simulated network failure');
      if (!resolve && random() < conflictRate) {
        const field = getTemplate(record.survey_template_id).fields.find((f) => !isEmpty(record.values[f.key]));
        if (field) return { status: 'conflict', server: { values: { [field.key]: `${record.values[field.key]} (older)` } } };
      }
      return accept(record);
    },
  };
}

/**
 * Drains the offline queue. Each record is attempted independently so one failure never blocks others; failed records stay queued with an attempt counter.
 */
export function createSyncService({ repo, transport, isOnline, logger, backoffMs = 300, clock = Date.now }) {
  async function pushWithRetry(record, opts) {
    let lastErr;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return await transport.push(record, opts);
      } catch (err) {
        lastErr = err;
        const retryable = !(err instanceof TransportError) || err.retryable;
        if (!retryable || attempt === MAX_ATTEMPTS) break;
        await sleep(backoffMs * 2 ** (attempt - 1));
      }
    }
    throw lastErr;
  }

  async function syncOne(recordId) {
    const record = await repo.get(recordId);
    if (!record) return { id: recordId, status: 'missing' };
    const actor = record.enumerator_id;
    let outgoing = { ...record, audit: appendAudit(record.audit, [auditEntry({ type: AUDIT_TYPES.submitted, at: clock(), actor })]) };
    const res = await pushWithRetry(outgoing);
    let note = '';
    if (res.status === 'conflict') {
      const { merged, conflicts } = resolveConflict(outgoing, res.server);
      const entries = conflicts.map((c) => auditEntry({
        type: AUDIT_TYPES.conflictResolved, at: clock(), actor: 'server', field: c.key, from: c.server, to: c.local, source: 'server',
      }));
      outgoing = { ...outgoing, values: merged, audit: appendAudit(outgoing.audit, entries) };
      await pushWithRetry(outgoing, { resolve: true });
      if (conflicts.length) note = `Conflict on ${conflicts.map((c) => c.label).join(', ')}; server had an older copy; kept your verified value.`;
    }
    await repo.markSynced(outgoing, note);
    logger?.info('sync.record_synced', { recordId, conflict: Boolean(note) });
    return { id: recordId, status: 'synced', note };
  }

  return {
    syncOne,
    /** @returns {Promise<{ offline: boolean, synced: object[], failed: object[] }>} */
    async syncAll() {
      if (!isOnline()) return { offline: true, synced: [], failed: [] };
      const queue = await repo.listQueue();
      const synced = [];
      const failed = [];
      for (const item of queue) {
        try {
          const r = await syncOne(item.record_id);
          if (r.status === 'synced') synced.push(r);
        } catch (err) {
          logger?.warn('sync.record_failed', { recordId: item.record_id, error: err });
          failed.push({ id: item.record_id, error: err });
          await repo.updateQueueItem({ ...item, attempts: (item.attempts || 0) + 1, last_error: err.name }).catch(() => {});
        }
      }
      return { synced, failed };
    },
  };
}
