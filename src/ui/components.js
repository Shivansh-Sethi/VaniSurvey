
import { escapeHtml as esc } from '../lib/html.js';
import { describeEntry } from '../core/audit.js';
import { icon } from './icons.js';

const timeFmt = (ms) => new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const shortValue = (v) => {
  if (v === undefined || v === null || v === '') return '—';
  const s = String(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

/**
 * Vertical timeline of audit entries, newest first.
 * @param {object[]} audit
 * @param {{ fields: { key: string, label: string }[] }} template
 * @param {{ limit?: number }} [opts]
 */
export function renderAuditTimeline(audit = [], template, { limit } = {}) {
  if (!audit.length) return '<div class="small">No changes recorded yet.</div>';
  const labelOf = Object.fromEntries(template.fields.map((f) => [f.key, f.label]));
  const entries = [...audit].reverse();
  const shown = limit ? entries.slice(0, limit) : entries;
  const items = shown.map((e) => {
    const change = e.field
      ? `<div class="tl-change"><b>${esc(labelOf[e.field] || e.field)}</b>: <span class="tl-from">${esc(shortValue(e.from))}</span> → <span class="tl-to">${esc(shortValue(e.to))}</span></div>`
      : '';
    return `<li class="tl-item tl-${esc(e.type)}"><span class="tl-dot"></span><div>
      <div class="tl-head"><span>${esc(describeEntry(e))}</span><time>${esc(timeFmt(e.at))}</time></div>
      ${change}<div class="tl-meta">by ${esc(e.actor)}${e.note ? ` · ${esc(e.note)}` : ''}</div></div></li>`;
  });
  const more = limit && entries.length > limit ? `<div class="small">+ ${entries.length - limit} earlier entries</div>` : '';
  return `<ol class="timeline">${items.join('')}</ol>${more}`;
}

/** Status chip: colour is never alone - always an icon and a text label. */
export function statusChip(flag) {
  const ic = flag.severity === 'critical' ? 'alert' : 'info';
  return `<span class="status-chip st-${esc(flag.severity)}">${icon(ic, 14)}<span>${esc(flag.label)}</span></span>`;
}
