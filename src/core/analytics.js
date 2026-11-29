// Generated with qStack
import { getTemplate } from '../config/templates.js';
import { checkRecord } from './verifier.js';
import { summarizeAudit } from './audit.js';
import { isEmpty } from '../lib/html.js';
import { activeFields } from './relevance.js';

const DAY_MS = 86_400_000;

export const FLAG_THRESHOLDS = Object.freeze({
  tooFastMs: 60_000,
  maxMissing: 2,
  manualOverrideShare: 0.5,
});

export const SEVERITY = Object.freeze({ warning: 'warning', critical: 'critical' });

export function median(values) {
  const nums = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Per-household quality metrics derived from the record and its audit trail. Pure. */
export function recordMetrics(record, template = getTemplate(record.survey_template_id)) {
  const asked = activeFields(template, record.values || {});
  const total = asked.length;
  const answered = asked.filter((f) => !isEmpty(record.values?.[f.key])).length;
  const audit = summarizeAudit(record.audit);
  const capturedByMachine = template.fields.filter((f) => ['voice', 'llm', 'local'].includes(record.meta?.[f.key]?.source)).length;
  const durationMs = record.completed_at && record.created_at ? record.completed_at - record.created_at : null;
  return {
    total,
    answered,
    completion: total ? answered / total : 0,
    durationMs,
    manualOverrides: audit.manualOverrides,
    overrideShare: capturedByMachine + audit.manualOverrides ? audit.manualOverrides / (capturedByMachine + audit.manualOverrides) : 0,
    corrections: Object.values(record.meta || {}).filter((m) => m?.corrected).length,
    conflicts: audit.conflicts,
  };
}

/**
 * Data-quality flags a supervisor should look at. Each flag has a stable code for filtering.
 * @returns {{ code: string, label: string, severity: string }[]}
 */
export function flagRecord(record, template = getTemplate(record.survey_template_id), metrics = recordMetrics(record, template)) {
  const flags = [];
  const check = checkRecord({ values: record.values || {}, meta: record.meta || {} }, template);
  for (const issue of check.issues) flags.push({ code: 'inconsistent', label: issue, severity: SEVERITY.critical });
  if (metrics.durationMs !== null && metrics.durationMs < FLAG_THRESHOLDS.tooFastMs) {
    flags.push({ code: 'too_fast', label: `Completed in ${Math.round(metrics.durationMs / 1000)}s`, severity: SEVERITY.critical });
  }
  const missing = metrics.total - metrics.answered;
  if (missing > FLAG_THRESHOLDS.maxMissing) flags.push({ code: 'incomplete', label: `${missing} of ${metrics.total} questions blank`, severity: SEVERITY.warning });
  if (metrics.manualOverrides >= 2 && metrics.overrideShare > FLAG_THRESHOLDS.manualOverrideShare) {
    flags.push({ code: 'heavy_edits', label: `${metrics.manualOverrides} voice answers overwritten by hand`, severity: SEVERITY.warning });
  }
  if (metrics.conflicts) flags.push({ code: 'conflict', label: 'Sync conflict was resolved', severity: SEVERITY.warning });
  return flags;
}

function lastNDays(now, days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) out.push(dayKey(now - i * DAY_MS));
  return out;
}

/**
 * Aggregates synced household records into the supervisor dashboard model. Pure.
 * @param {object[]} records full server-side records (values, meta, audit)
 * @param {{ now: number, days?: number, templateId?: string, enumeratorId?: string }} opts
 */
export function buildSupervisorReport(records, { now, days = 7, templateId = 'all', enumeratorId = 'all' }) {
  const window = new Set(lastNDays(now, days));
  const inScope = records.filter((r) => r.completed_at && window.has(dayKey(r.completed_at)));
  const enumerators = [...new Set(inScope.map((r) => r.enumerator_id || 'unassigned'))].sort();
  const filtered = inScope.filter((r) => (templateId === 'all' || r.survey_template_id === templateId)
    && (enumeratorId === 'all' || (r.enumerator_id || 'unassigned') === enumeratorId));

  const rows = filtered.map((r) => {
    const template = getTemplate(r.survey_template_id);
    const metrics = recordMetrics(r, template);
    return { record: r, template, metrics, flags: flagRecord(r, template, metrics) };
  });

  const byDay = lastNDays(now, days).map((date) => ({ date, count: rows.filter((x) => dayKey(x.record.completed_at) === date).length }));

  const byTemplate = Object.values(rows.reduce((acc, x) => {
    acc[x.template.id] ||= { id: x.template.id, name: x.template.name, count: 0 };
    acc[x.template.id].count++;
    return acc;
  }, {})).sort((a, b) => b.count - a.count);

  const byEnumerator = Object.values(rows.reduce((acc, x) => {
    const id = x.record.enumerator_id || 'unassigned';
    acc[id] ||= { id, rows: [] };
    acc[id].rows.push(x);
    return acc;
  }, {})).map(({ id, rows: rs }) => ({
    id,
    count: rs.length,
    avgCompletion: rs.reduce((s, x) => s + x.metrics.completion, 0) / rs.length,
    medianDurationMs: median(rs.map((x) => x.metrics.durationMs)),
    flagged: rs.filter((x) => x.flags.length).length,
    manualOverrides: rs.reduce((s, x) => s + x.metrics.manualOverrides, 0),
  })).sort((a, b) => b.count - a.count);

  const fieldStats = {};
  for (const x of rows) {
    for (const f of activeFields(x.template, x.record.values || {})) {
      const key = `${x.template.id}:${f.key}`;
      fieldStats[key] ||= { key, label: f.label, template: x.template.name, blank: 0, overridden: 0 };
      if (isEmpty(x.record.values?.[f.key])) fieldStats[key].blank++;
    }
    let lastSource = {};
    for (const e of x.record.audit || []) {
      if (e.type !== 'field_changed') continue;
      if (e.source === 'typed' && ['voice', 'llm', 'local', 're-spoken'].includes(lastSource[e.field])) {
        const key = `${x.template.id}:${e.field}`;
        if (fieldStats[key]) fieldStats[key].overridden++;
      }
      lastSource = { ...lastSource, [e.field]: e.source };
    }
  }
  const fields = Object.values(fieldStats);
  const top = (metric) => fields.filter((f) => f[metric] > 0).sort((a, b) => b[metric] - a[metric]).slice(0, 6);

  const flagged = rows
    .filter((x) => x.flags.length)
    .sort((a, b) => b.flags.filter((f) => f.severity === SEVERITY.critical).length - a.flags.filter((f) => f.severity === SEVERITY.critical).length
      || b.record.completed_at - a.record.completed_at)
    .map((x) => ({ id: x.record.record_id, enumerator: x.record.enumerator_id || 'unassigned', template: x.template.name, completedAt: x.record.completed_at, flags: x.flags, demo: Boolean(x.record.demo) }));

  return {
    filters: { days, templateId, enumeratorId, enumerators },
    kpis: {
      households: rows.length,
      avgCompletion: rows.length ? rows.reduce((s, x) => s + x.metrics.completion, 0) / rows.length : null,
      medianDurationMs: median(rows.map((x) => x.metrics.durationMs)),
      flagged: flagged.length,
    },
    byDay,
    byTemplate,
    byEnumerator,
    mostBlank: top('blank'),
    mostOverridden: top('overridden'),
    flagged,
  };
}

/** Formats a duration as "4m 05s" (or "-" when unknown). */
export function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '-';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}
