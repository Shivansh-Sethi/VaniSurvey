
import { formatDate } from '../core/dates.js';
import { escapeHtml as esc, isEmpty } from '../lib/html.js';
import { formatDuration } from '../core/analytics.js';
import { getTemplate } from '../config/templates.js';
import { icon, templateIcon } from './icons.js';
import { renderAuditTimeline, statusChip } from './components.js';
import { renderShell } from './views.js';
import { renderSupervisorTabs } from './admin-views.js';
import { SYNC_STATUS } from '../data/records.js';

const DAY_OPTIONS = [7, 14, 30];
const pct = (x) => (x == null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
const dayLabel = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function tile(label, value, sub = '') {
  return `<div class="stat"><div><span>${esc(label)}</span><b>${esc(value)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`;
}

function tableToggle(head, rows) {
  return `<details class="viz-table"><summary>Show table</summary><table class="tbl"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
}

function niceMax(n) {
  if (n <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(n));
  return Math.ceil(n / step) * step;
}

/** Single-series column chart (one hue). Labels only the latest day and the peak; the rest live in tooltip + table. */
export function renderColumnChart(byDay) {
  const max = niceMax(Math.max(...byDay.map((d) => d.count), 0));
  const peak = byDay.reduce((m, d) => (d.count > m.count ? d : m), byDay[0]);
  const lastIdx = byDay.length - 1;
  const dense = byDay.length > 14;
  const cols = byDay.map((d, i) => {
    const h = (d.count / max) * 100;
    const labelled = d.count > 0 && (i === lastIdx || d === peak);
    const tip = `${d.count} households (${fullDay(d.date)})`;
    const showAxis = !dense || i % 2 === 0 || i === lastIdx;
    return `<div class="vcol" tabindex="0" data-tip="${esc(tip)}" aria-label="${esc(tip)}">
      <div class="vcol-area" aria-hidden="true">${labelled ? `<span class="vcol-val" style="bottom:calc(${h}% + 4px)">${d.count}</span>` : ''}<span class="vcol-bar" style="height:${h}%"></span></div>
      <span class="vcol-lbl">${showAxis ? esc(dayLabel(d.date)) : ''}</span></div>`;
  }).join('');
  const total = byDay.reduce((s, d) => s + d.count, 0);
  return `<div class="vchart" role="img" aria-label="${total} households surveyed per day, ${total} in total">
    <div class="vchart-grid"><span style="bottom:100%"><i>${max}</i></span><span style="bottom:50%"><i>${max / 2}</i></span><span style="bottom:0"><i>0</i></span></div>
    <div class="vchart-cols">${cols}</div></div>
    ${tableToggle(['Day', 'Households'], byDay.map((d) => [fullDay(d.date), d.count]))}`;
}

/** Ranked horizontal bars, one hue, largest first. */
export function renderRankedBars(items, { valueOf, labelOf, subOf = () => '', format = String, unit = '' } = {}) {
  if (!items.length) return '<div class="small">Nothing to show for this period.</div>';
  const max = Math.max(...items.map(valueOf), 1);
  const rows = items.map((it) => {
    const v = valueOf(it);
    const tip = `${format(v)}${unit} — ${labelOf(it)}${subOf(it) ? ` (${subOf(it)})` : ''}`;
    return `<div class="hbar" tabindex="0" data-tip="${esc(tip)}" aria-label="${esc(tip)}">
      <div class="hbar-lbl"><span>${esc(labelOf(it))}</span>${subOf(it) ? `<small>${esc(subOf(it))}</small>` : ''}</div>
      <span class="hbar-track"><span class="hbar-fill" style="width:${(v / max) * 100}%"></span></span><span class="hbar-val">${esc(format(v))}</span></div>`;
  });
  return `<div class="hbars">${rows.join('')}</div>`;
}

function filtersRow(vm) {
  const f = vm.supervisor.report?.filters || { days: vm.supervisor.days, enumerators: [] };
  const sup = vm.supervisor;
  const opt = (val, label, current) => `<option value="${esc(val)}" ${String(current) === String(val) ? 'selected' : ''}>${esc(label)}</option>`;
  return `<div class="filters" role="group" aria-label="Filters">
    <label>Period<select data-input="sup-days">${DAY_OPTIONS.map((d) => opt(d, `Last ${d} days`, sup.days)).join('')}</select></label>
    <label>Survey<select data-input="sup-template">${opt('all', 'All surveys', sup.templateId)}${vm.templates.map((t) => opt(t.id, t.name, sup.templateId)).join('')}</select></label>
    <label>Enumerator<select data-input="sup-enumerator">${opt('all', 'All enumerators', sup.enumeratorId)}${f.enumerators.map((e) => opt(e, e, sup.enumeratorId)).join('')}</select></label>
    <button class="btn ghost sm" data-action="sup-refresh">${icon('sync', 15)} Refresh</button>
  </div>`;
}

function enumeratorTable(rows) {
  if (!rows.length) return '<div class="small">No enumerators in this period.</div>';
  return `<table class="tbl"><thead><tr><th>Enumerator</th><th class="num">Households</th><th class="num">Avg completion</th><th class="num">Median time</th><th class="num">Hand edits</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.enumerator)}</td><td class="num">${r.count}</td><td class="num"><span class="meter" aria-hidden="true"><i style="width:${Math.round(r.avgCompletion * 100)}%"></i></span>${pct(r.avgCompletion)}</td><td class="num">${formatDuration(r.medianDurationMs)}</td><td class="num">${r.manualOverrides}</td></tr>`).join('')}</tbody></table>`;
}

function flaggedTable(rows) {
  if (!rows.length) return `<div class="empty-state">${icon('check', 18)}<div>No households need review in this period</div></div>`;
  return `<table class="tbl flagged-table"><thead><tr><th>Record</th><th>Enumerator</th><th>Survey</th><th>Why</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr>
    <td data-label="Record"><code>${esc(r.id)}</code>${r.demo ? '<small class="src-tag">sample</small>' : ''}</td><td data-label="Enumerator">${esc(r.enumerator)}</td><td data-label="Survey">${esc(r.template)}</td>
    <td data-label="Why"><div class="chips-col">${r.flags.map(statusChip).join('')}</div></td>
    <td class="num" data-label="Action"><button class="btn ghost sm" data-action="sup-record" data-id="${esc(r.id)}">View</button></td></tr>`).join('')}</tbody></table>`;
}

export function renderSupervisor(vm) {
  const sup = vm.supervisor;
  const rep = sup.report;
  let body;
  const tabs = renderSupervisorTabs(vm.screen);
  if (sup.loading && !rep) {
    body = `${filtersRow(vm)}<div class="card"><div class="small">Loading synced surveys...</div></div>`;
  } else if (sup.error) {
    body = `${filtersRow(vm)}<div class="msg warn" role="alert">${icon('alert', 18)}<div>${esc(sup.error)}</div></div>`;
  } else if (!rep || (!sup.hasDemo && !rep.filters.enumerators.length)) {
    body = `${filtersRow(vm)}<div class="card empty-state">${icon('inbox', 40)}<div>No synced surveys yet</div>
      <div class="small">Surveys appear here after they sync. For a walkthrough, load clearly-marked demo data.</div>
      <button class="btn pri sm" data-action="load-demo" style="margin-top:12px">${icon('plus', 15)} Load demo data</button></div>`;
  } else {
    const h = rep.kpis;
    body = `${filtersRow(vm)}
      <div class="stats">
        ${tile('Households surveyed', String(h.households), `last ${rep.filters.days} days`)}
        ${tile('Average completion', pct(h.avgCompletion), 'questions answered')}
        ${tile('Median time per household', formatDuration(h.medianDurationMs), 'start to complete')}
        ${tile('Flagged for review', String(h.flagged), h.households ? `${Math.round((h.flagged / h.households) * 100)}% of households` : '')}
      </div>
      <div class="grid home-grid">
        <div class="col">
          <div class="card"><div class="card-head"><h2>Households surveyed per day</h2></div>${renderColumnChart(rep.byDay)}</div>
          <div class="card"><div class="card-head"><h2>Households to review</h2><span class="small">${rep.flagged.length} flagged</span></div>${flaggedTable(rep.flagged)}</div>
          <div class="card"><div class="card-head"><h2>Enumerators</h2></div>${enumeratorTable(rep.byEnumerator)}</div>
        </div>
        <div class="col">
          <div class="card"><h2>Households by survey</h2><div class="card-sub small">Count in period</div>
            ${renderRankedBars(rep.byTemplate, { valueOf: (x) => x.count, labelOf: (x) => x.name, unit: ' households' })}
            ${tableToggle(['Survey', 'Households'], rep.byTemplate.map((x) => [x.name, x.count]))}
          </div>
          <div class="card"><h2>Questions most often left blank</h2><div class="card-sub small">Households where the answer is missing</div>
            ${renderRankedBars(rep.mostBlank, { valueOf: (x) => x.blank, labelOf: (x) => x.label, subOf: (x) => x.template, unit: ' blank' })}
            ${tableToggle(['Question', 'Survey', 'Blank'], rep.mostBlank.map((x) => [x.label, x.template, x.blank]))}
          </div>
          <div class="card"><h2>Voice answers most often corrected by hand</h2><div class="card-sub small">From the audit trail - where extraction needs work</div>
            ${renderRankedBars(rep.mostOverridden, { valueOf: (x) => x.overridden, labelOf: (x) => x.label, subOf: (x) => x.template, unit: ' corrections' })}
            ${tableToggle(['Question', 'Survey', 'Corrections'], rep.mostOverridden.map((x) => [x.label, x.template, x.overridden]))}
          </div>
        </div>
      </div>`;
  }
  body = tabs + body;
  const sub = `Synced households · data quality and audit${sup.hasDemo ? ' · includes demo data (IDs starting DEMO-)' : ''}`;
  return renderShell(vm, { title: 'Supervisor dashboard', sub, body });
}

export function renderSupervisorFlagged(vm) {
  const rep = vm.supervisor.report;
  const rows = rep?.flagged || [];
  const content = vm.supervisor.error
    ? `<div class="msg warn" role="alert">${icon('alert', 18)}<div>${esc(vm.supervisor.error)}</div></div>`
    : vm.supervisor.loading && !rep
    ? '<div class="small">Loading flagged surveys...</div>'
    : flaggedTable(rows);
  const body = `${filtersRow(vm)}
    <div class="card"><div class="card-head"><h2>Flagged surveys</h2><span class="small">${rows.length} for review</span></div>${content}</div>`;
  return renderShell(vm, { title: 'Flagged items', sub: 'Synced surveys that need a supervisor review', body });
}

export function renderEnumeratorFlagged(vm) {
  const flagged = vm.enumeratorFlagged;
  const rows = flagged.items.map((r) => {
    const updated = r.completedAt ? new Date(r.completedAt).toLocaleDateString() : 'Previously submitted';
    const action = r.localStatus === SYNC_STATUS.queued
      ? '<span class="badge b-queued">Update queued</span>'
      : `<button class="btn pri sm" data-action="enum-update-flagged" data-id="${esc(r.id)}">${r.localStatus === SYNC_STATUS.draft ? 'Resume update' : 'Update answers'}</button>`;
    return `<article class="card draft-card flagged-enumerator-card">
      <div class="draft-card-main"><span class="tpl-ic">${icon('alert', 20)}</span>
        <div class="draft-card-info"><b>${esc(r.id)}${r.demo ? ' <span class="src-tag">sample</span>' : ''}</b><span>${esc(r.template)}</span><small>Submitted ${esc(updated)}</small></div></div>
      <div class="chips-col">${r.flags.map(statusChip).join('')}</div>
      <div class="flagged-enumerator-action">${action}</div>
    </article>`;
  }).join('');
  const content = flagged.error
    ? `<div class="msg warn" role="alert">${icon('alert', 18)}<div>${esc(flagged.error)}</div></div>`
    : flagged.loading && !flagged.items.length
      ? '<div class="small">Loading your flagged surveys...</div>'
      : rows
        ? `<div class="draft-list">${rows}</div>`
        : `<div class="empty-state">${icon('check', 30)}<div>No flagged surveys to update</div><small>Surveys you submitted that need corrections will appear here.</small></div>`;
  const body = `<div class="card"><div class="card-head"><h2>Your flagged surveys</h2><span class="small">${flagged.items.length} to update</span></div>
    <p class="small">Your flagged surveys and shared sample items appear here. Updating one keeps its existing record ID and audit history.</p>
    ${content}</div>`;
  return renderShell(vm, { title: 'Flagged items', sub: 'Review and update your submitted surveys', body });
}

export function renderSupervisorRecord(vm) {
  const r = vm.supervisor.detail;
  if (!r) return renderSupervisor(vm);
  const t = getTemplate(r.survey_template_id);
  const [ic, fg, bg] = templateIcon(t.id);
  const d = vm.supervisor.detailMetrics;
  const flags = vm.supervisor.detailFlags;
  const answers = t.fields.map((f) => {
    const v = r.values?.[f.key];
    const src = r.meta?.[f.key]?.source;
    return `<div class="sum-row"><span>${esc(f.label)}</span><span class="${isEmpty(v) ? 'empty' : ''}">${isEmpty(v) ? 'Not answered' : esc(f.type === 'date' ? formatDate(v) : v)}${src ? `<span class="src-tag">${esc(src)}</span>` : ''}</span></div>`;
  }).join('');
  const body = `
    <div class="card rec-head"><span class="avatar" style="color:${fg};background:${bg}">${icon(ic, 20)}</span><div class="rec-meta"><b>${esc(r.record_id)}</b><span class="small">${esc(t.name)} · ${esc(r.enumerator_id || 'unassigned')}</span></div>${r.demo ? '<span class="src-tag">demo data</span>' : ''}</div>
    <div class="rec-kv"><span>Completion</span><b>${pct(d.completion)}</b></div>
    <div class="rec-kv"><span>Time</span><b>${esc(formatDuration(d.durationMs))}</b></div>
    <div class="rec-kv"><span>Hand edits</span><b>${d.manualOverrides}</b></div>
    ${flags.length ? `<div class="card"><h2>Why this household is flagged</h2><div class="chips-col" style="margin-top:10px">${flags.map(statusChip).join('')}</div></div>` : ''}
    <div class="grid sub-grid">
      <div class="card"><div class="card-head"><h2>Answers</h2></div>${answers}</div>
      <div class="card"><div class="card-head"><h2>Audit trail</h2><span class="small">${(r.audit || []).length} entries</span></div>${renderAuditTimeline(r.audit, t)}</div>
    </div>`;
  return renderShell(vm, { title: `Audit · ${r.record_id}`, sub: `${t.name} · ${r.enumerator_id || 'unassigned'}`, body });
}
