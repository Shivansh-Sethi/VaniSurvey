// Generated with qStack
import { formatDate } from '../core/dates.js';
import { escapeHtml as esc, isEmpty } from '../lib/html.js';
import { optionLabels } from '../config/templates.js';
import { SYNC_STATUS } from '../data/records.js';
import { icon, templateIcon } from './icons.js';
import { renderAuditTimeline } from './components.js';
import { promptFor } from '../config/prompts.js';
import { activeFields, isFollowUp, missingRequired } from '../core/relevance.js';
import { checkRecord } from '../core/verifier.js';

/**
 * Pure view functions: (viewModel) -> HTML string. All interactive elements declare
 * data-action / data-input so the controller can use event delegation.
 */

const STEPS = ['capture', 'verify', 'submit'];

export function badge(status) {
  const cls = status === SYNC_STATUS.synced ? 'b-synced' : status === SYNC_STATUS.queued ? 'b-queued' : 'b-draft';
  const label = status === SYNC_STATUS.synced ? 'Synced' : status === SYNC_STATUS.queued ? 'Queued' : 'Draft';
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

export function confidenceBadge(meta) {
  if (!meta) return '';
  const cls = meta.confidence >= 0.85 ? 'c-hi' : meta.confidence >= 0.7 ? 'c-mid' : 'c-lo';
  const label = meta.needsTranslation ? 'Needs review: not in English' : meta.converted ? 'In English'
    : meta.source === 'typed' ? 'Edited' : meta.source === 're-spoken' ? 'Re-spoken' : `${Math.round(meta.confidence * 100)}%`;
  return `<span class="conf ${cls}">${esc(label)}${meta.corrected ? ' · fixed' : ''}</span>`;
}

function message(m) {
  const ic = m.kind === 'ok' ? 'check' : m.kind === 'warn' ? 'alert' : 'info';
  return `<div class="msg ${esc(m.kind)}" role="status">${icon(ic, 20)}<div>${esc(m.hi)}${m.hi ? `<span class="hi">${esc(m.en)}</span>` : ''}</div></div>`; 
}

const messageList = (list) => (list.length ? `<div class="msgs">${list.map(message).join('')}</div>` : '');

function stat(n, label, ic, fg, bg) {
  return `<div class="stat"><span class="s-ic" style="color:${fg};background:${bg}">${icon(ic, 22)}</span><div><b>${n}</b><span>${esc(label)}</span></div></div>`; /* [cut off / unclear] */
}

export function renderShell(vm, { title, sub = '', body }) {
  const idx = STEPS.indexOf(vm.screen);
  const rec = vm.record;
  const isSupervisor = vm.user?.role === 'supervisor';
  const constSteps = ['Record conversation', 'Verify answers', 'Submit & queue']; /* [unclear] */
  const steps = constSteps
    .map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'cur' : ''}"><span class="dot">${i < idx ? icon('check', 12) : i + 1}</span><span>${esc(s)}</span></li>`)
    .join('');
  const workflow = idx >= 0 ? `<ol class="flow-steps" aria-label="Survey progress">${steps}</ol>` : '';
  return `<div class="shell">
<aside class="side">
  <div class="brand"><div class="logo">${icon('mic', 20)}</div><div><b>VaniSurvey</b><small>Voice-first field survey</small></div></div>
  <nav class="primary-nav ${isSupervisor ? 'supervisor-nav' : 'field-nav'}"><button class="nav ${vm.screen === 'home' ? 'on' : ''}" data-action="nav-home">${icon('home', 18)} Dashboard</button>
  <button class="nav" data-action="nav-start">${icon('plus', 18)} New survey</button>
  <button class="nav ${vm.screen === 'drafts' ? 'on' : ''}" data-action="nav-drafts">${icon('save', 18)} Draft forms</button>
  ${isSupervisor ? `<button class="nav ${['supervisor', 'supervisor-record'].includes(vm.screen) ? 'on' : ''}" data-action="nav-supervisor">${icon('chart', 18)} Reports</button>
  <button class="nav ${vm.screen === 'supervisor-forms' ? 'on' : ''}" data-action="nav-forms">${icon('doc', 18)} Survey forms</button>
  ` : ''}<button class="nav ${['supervisor-flagged', 'enumerator-flagged'].includes(vm.screen) ? 'on' : ''}" data-action="nav-flagged">${icon('alert', 18)} Flagged items</button></nav>
  ${idx >= 0 ? `<div class="side-sec"><div class="side-lbl">Survey progress</div><ol class="vsteps">${steps}</ol></div>` : ''}
  <div class="cur-rec">${rec ? `<div class="side-sec"><div class="side-lbl">Active record</div><b>${esc(rec.record_id)}</b><small>${esc(vm.template.name)}</small></div>` : ''}</div>
  <div class="side-foot">${vm.user ? `<div class="user-chip"><span class="avatar-sm">${esc(vm.user.name.trim()[0] || '?')}</span><div><b>${esc(vm.user.name)}</b><small>${esc(vm.user.id)} · ${esc(vm.user.role)}</small></div></div>` : ''}
    <button class="icon-btn dark" data-action="sign-out" aria-label="Sign out" title="Sign out">${icon('logout', 16)}</button></div>
  <div class="net-box"><button class="net ${vm.online ? '' : 'off'}" data-action="toggle-network">${icon(vm.online ? 'wifi' : 'wifioff', 15)}<span>${vm.online ? 'Online' : 'Offline'}</span></button>
    <small>Click to simulate network loss</small></div>
</aside>
<div class="content">
  <div class="topbar">${!['home', 'drafts', 'supervisor', 'supervisor-forms', 'supervisor-team', 'supervisor-flagged', 'enumerator-flagged'].includes(vm.screen) ? `<button class="icon-btn" data-action="back" aria-label="Back">${icon('back', 18)}</button>` : ''}
    <div class="tb-title"><h1>${esc(title)}</h1>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div></div>
  ${workflow}
  <div class="page">${vm.storageWarning ? message({ kind: 'warn', en: vm.storageWarning }) : ''}${body}</div>
</div></div>`;
}

function draftItem(vm, draft) {
  const t = vm.templateOf(draft.survey_template_id);
  const [ic, fg, bg] = templateIcon(t.id);
  const asked = activeFields(t, draft.values);
  const answered = asked.filter((f) => !isEmpty(draft.values[f.key])).length;
  const progress = asked.length ? Math.round((answered / asked.length) * 100) : 0;
  const who = draft.values[t.fields[0].key]; // the first question names the respondent, as in today's table
  const saved = draft.updated_at
    ? new Date(draft.updated_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  return `<li class="resume-item">
    <span class="tpl-ic" style="color:${fg};background:${bg}">${icon(ic, 18)}</span>
    <div class="draft-info"><b><span class="mono">${esc(draft.record_id)}</span>${isEmpty(who) ? '' : ` · ${esc(who)}`}</b>
      <small>${esc(t.name)}${draft.demo ? ' · sample draft' : ''}</small>
      <small>${answered}/${asked.length} answered${saved ? ` · saved ${esc(saved)}` : ''}</small>
      <div class="prog-wrap" aria-hidden="true"><span class="prog-bar" style="width:${progress}%"></span></div></div>
    <button class="btn pri sm" data-action="resume" data-id="${esc(draft.record_id)}" aria-label="Resume ${esc(draft.record_id)}">Resume ${icon('arrow', 15)}</button></li>`;
}

function draftsCard(vm) {
  if (!vm.drafts.length) return '';
  return `<div class="card drafts"><div class="card-head"><h2>Draft forms (${vm.drafts.length})</h2><span class="tag">Unfinished</span></div>
    <ul class="resume-list">${vm.drafts.map((d) => draftItem(vm, d)).join('')}</ul></div>`;
}

function todayTable(vm) {
  if (!vm.today.length) {
    return `<div class="empty-state">${icon('inbox', 30)}<div>No surveys completed yet today</div><small>Your submitted surveys will appear here.</small></div>`;
  }
  const rows = vm.today.map((r) => {
    const t = vm.templateOf(r.survey_template_id);
    const [ic, fg, bg] = templateIcon(t.id);
    const who = r.title || r.values?.[t.fields[0].key] || '-';
    return `<tr><td class="mono">${esc(r.record_id)}${r.demo ? '<small class="src-tag">demo data</small>' : ''}</td><td>${esc(who)}</td>
      <td><div class="t-survey"><span class="tpl-ic" style="color:${fg};background:${bg}">${icon(ic, 16)}</span>${esc(t.name)}</div></td>
      <td>${badge(r.sync_status)}${r.conflict_note ? `<small class="ri-note">${esc(r.conflict_note)}</small>` : ''}</td></tr>`;
  });
  return `<table class="tbl"><thead><tr><th>Record</th><th>Respondent</th><th>Survey</th><th>Status</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

export function renderHome(vm) {
  const s = vm.settings;
  const isSupervisor = vm.user?.role === 'supervisor';
  const queued = vm.today.filter((r) => r.sync_status === SYNC_STATUS.queued).length;
  const synced = vm.today.filter((r) => r.sync_status === SYNC_STATUS.synced).length;
  const operatorName = vm.user.name.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const operatorRole = isSupervisor ? 'Supervisor' : 'Enumerator';
  const templates = vm.templates.map((t) => {
    const [ic, fg, bg] = templateIcon(t.id);
    const sel = t.id === s.templateId;
    return `<button class="tpl ${sel ? 'sel' : ''}" data-action="select-template" data-id="${esc(t.id)}" aria-pressed="${sel}">
      <span class="tpl-ic" style="color:${fg};background:${bg}">${icon(ic, 22)}</span>
      <span class="tpl-txt"><b>${esc(t.name)}</b><small>${esc(t.hi)} · ${t.fields.length} questions</small></span>
      <span class="radio">${sel ? icon('check', 13) : ''}</span></button>`;
  }).join('');
  const adapters = vm.adapterOptions
    .map((a) => `<option value="${esc(a.id)}" ${s.adapter === a.id ? 'selected' : ''} ${a.available ? '' : 'disabled'}>${esc(a.label)}</option>`)
    .join('');
  const body = `
    <div class="stats">
      ${stat(vm.today.length, 'Completed today', 'doc', '#0d7a5f', '#e3f4ee')}
      ${stat(queued, 'Queued offline', 'inbox', '#b45309', '#fef3c7')}
      ${stat(synced, 'Synced', 'check', '#1d4ed8', '#dbeafe')}
      ${stat(vm.draftCount, 'Drafts on device', 'save', '#6d28d9', '#ede9fe')}
    </div>
    <div class="grid home-grid ${vm.drafts.length ? 'has-draft' : 'no-draft'}">
      <div class="col">${draftsCard(vm)}
        <div class="card"><div class="card-head"><h2>Today's surveys</h2>
          <button class="btn ghost sm" data-action="sync-all" ${vm.syncing ? 'disabled' : ''}>${icon('sync', 15)} ${vm.syncing ? 'Syncing...' : 'Sync all now'}</button></div>
          ${todayTable(vm)}</div>
      </div>
      <div class="col">
        <div class="card"><h2>Start a survey</h2><div class="small">Choose the schema to fill for the next household · सर्वे चुनें</div>
          <div class="tpl-list">${templates}</div>
          <button class="btn pri" data-action="start" style="margin-top:16px">${icon('plus', 20)} Start new survey</button>
          <div class="assigned-as small">Surveys saved under <b>${esc(operatorName || vm.user.name)}</b> · ${operatorRole} (${esc(vm.user.id)})</div>
          ${isSupervisor
            ? `<label class="lbl" for="prefix" style="margin-top:14px">Survey ID prefix</label>
              <div class="prefix-row"><input id="prefix" data-input="prefix" value="${esc(s.prefix)}" maxlength="10" autocomplete="off" />
                <span class="id-pill">Next ID: <b data-ref="next-id">${esc(vm.nextId)}</b></span></div>`
            : `<div class="assigned-as id-note small">Survey IDs are assigned automatically · Next ID <b>${esc(vm.nextId)}</b></div>`}
        </div>
        <details class="card settings"><summary>Settings</summary>
          <label class="lbl" for="adapter" style="margin-top:14px">Speech input</label>
          <select id="adapter" data-input="adapter" class="option">
            <option value="auto" ${s.adapter === 'auto' ? 'selected' : ''}>Auto (best available)</option>${adapters}
          </select>
          ${isSupervisor ? `<label class="lbl" for="llm" style="margin-top:14px">Extraction endpoint (optional override, HTTPS)</label>
            <input id="llm" data-input="llm" type="url" placeholder="Blank = this server's /api/extract" value="${esc(s.llmEndpoint)}" />` : ''}
          <div class="small" style="margin-top:10px">Drafts stay on this device until they sync.</div>
        </details>
      </div>
    </div>`;
  const h = vm.now.getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const date = vm.now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return renderShell(vm, { title: `Namaste, ${operatorName || 'there'}`, sub: `${greet} · ${date}`, body }); /* [unclear] */
}

export function renderDrafts(vm) {
  const rows = vm.drafts.map((draft) => {
    const t = vm.templateOf(draft.survey_template_id);
    const [ic, fg, bg] = templateIcon(t.id);
    const fields = activeFields(t, draft.values || {});
    const answered = fields.filter((f) => !isEmpty(draft.values?.[f.key])).length;
    const progress = fields.length ? Math.round((answered / fields.length) * 100) : 0;
    const updated = Number.isFinite(draft.updated_at) ? new Date(draft.updated_at).toLocaleString() : 'Saved on this device';
    return `<article class="card draft-card">
      <div class="draft-card-main"><span class="tpl-ic" style="color:${fg};background:${bg}">${icon(ic, 20)}</span>
        <div class="draft-card-info"><b>${esc(draft.record_id)}${draft.demo ? ' <span class="src-tag">sample</span>' : ''}</b><span>${esc(t.name)}</span><small>${esc(draft.enumerator_id || 'Unassigned')} · Updated ${esc(updated)}</small></div></div>
      <div class="draft-card-progress"><span>${answered}/${fields.length} answered</span><div class="prog-wrap"><span class="prog-bar" style="width:${progress}%"></span></div></div>
      <button class="btn pri sm" data-action="resume" data-id="${esc(draft.record_id)}">Resume draft ${icon('arrow', 16)}</button>
    </article>`;
  }).join('');
  const body = `<div class="card-head"><h2>Draft forms on this device</h2><span class="small">${vm.drafts.length}</span></div>
    ${rows ? `<div class="draft-list">${rows}</div>` : `<div class="empty-state">${icon('save', 30)}<div>No draft forms saved yet</div><small>Start a survey and it will appear here automatically.</small></div>`}`;
  return renderShell(vm, { title: 'Draft forms', sub: 'Continue surveys saved on this device', body });
}

function speakButton(key, label, speakingKey, cls = 'fspk') {
  const on = speakingKey === key;
  return `<button class="${cls}" ${on ? 'on' : ''} data-action="speak-field" data-key="${esc(key)}" aria-pressed="${on}" aria-label="${on ? 'Stop reading' : 'Read the question aloud'}: ${esc(label)}"
    title="${on ? 'Stop reading' : 'Read the question aloud'}">${icon(on ? 'stop' : 'volume', 17)}</button>`;
}

/**
 * "Ask next" panel. Each unanswered question is a button that reads it aloud.
 * @param {{ speakingKey: string|null, tts?: boolean }} [opts]
 */
export function renderMissing(template, record, { speakingKey, tts = false } = {}) {
  const asked = activeFields(template, record.values);
  const missing = asked.filter((f) => isEmpty(record.values[f.key]));
  const done = asked.length - missing.length;
  const progress = asked.length ? Math.round((done / asked.length) * 100) : 100;
  const items = missing.map((f) => {
    const btn = tts
      ? `<button class="missing-speak ${speakingKey === f.key ? 'on' : ''}" data-action="speak-field" data-key="${esc(f.key)}" aria-label="Read aloud: ${esc(f.label)}" title="Read question aloud">${icon(speakingKey === f.key ? 'stop' : 'volume', 14)}</button>`
      : '';
    return `<div class="missing-item">${btn}<span><b>${esc(f.label)}</b><small>${esc(f.hi)}</small></span></div>`;
  }).join('');
  const next = missing[0];
  const readNext = tts && next
    ? `<button class="btn pri read-next ${speakingKey === next.key ? 'on' : ''}" data-action="speak-field" data-key="${esc(next.key)}">${icon(speakingKey === next.key ? 'stop' : 'volume', 18)}${speakingKey === next.key ? 'Stop reading' : 'Read next question aloud · ' + esc(next.label)}</button>`
    : '';
  return `<section class="card missing ${missing.length ? 'has-missing' : 'complete'}" role="status" aria-live="polite">
    <div class="missing-head"><div><b>${missing.length ? `${missing.length} ${missing.length === 1 ? 'answer needs' : 'answers need'} review` : 'All answers captured'}</b><small>${done} of ${asked.length} answered</small></div>
      <span class="missing-count">${done}/${asked.length}</span></div>
    <div class="prog-wrap" role="progressbar" aria-label="Survey answers completed" aria-valuemin="0" aria-valuemax="${asked.length}" aria-valuenow="${done}">
      <span class="prog-bar" style="width:${progress}%"></span></div>
    ${missing.length ? `<div class="missing-list"><h3>Still to answer</h3><div class="missing-items">${items}</div>${readNext}</div>` : '<p class="missing-done">Every active question has an answer. You can continue to review.</p>'}
  </section>`;
}

export function renderConsent(vm) {
  const rec = vm.record;
  const body = `<div class="card consent">
    <div class="consent-ic">${icon('shield', 42)}</div><h2>Ask for voice consent</h2>
    <div class="small">Read this to the respondent · अनुमति लें</div>
    <blockquote class="blockquote">"Kya hum aapki baat record kar sakte hain? Sirf survey ke liye."</blockquote>
    <ul class="assure"><li>${icon('check', 18)} Speech is turned into text on the device</li><li>${icon('check', 18)} Audio is never stored, only answers</li></ul>
    <div class="row"><button class="btn ghost" data-action="no-consent">Continue without voice</button>
      <button class="btn pri" data-action="consent">${icon('check', 20)} Respondent agreed</button></div></div>`;
  return renderShell(vm, { title: 'Voice consent', sub: `${vm.record.record_id} · ${vm.template.name}`, body });
}

export function renderCapture(vm) {
  const rec = vm.record;
  if (!rec.consent) return renderConsent(vm);
  const voiceOff = rec.consent === 'none';
  const samples = vm.samples.map((s, i) => `<button data-action="sample" data-index="${i}">${esc(s.label)}</button>`).join('');
  const micLabel = vm.recording ? 'Recording now · click to stop'
    : vm.simulating ? 'Sample conversation in progress'
      : voiceOff ? 'Voice off · type the conversation'
        : vm.adapterId === 'wispr' ? 'Ready for Wispr Flow · use its hotkey to speak'
          : vm.adapterId === 'manual' ? 'Manual entry selected · type below'
            : 'Click to start microphone recording';
  const micActionLabel = voiceOff ? 'Voice input is off'
    : vm.recording ? 'Stop recording'
      : vm.adapterId === 'wispr' ? 'Focus transcript for Wispr Flow'
        : vm.adapterId === 'manual' ? 'Focus transcript for typing'
          : 'Start microphone recording';
  const body = `<div class="grid cap-grid">
    <div class="col sticky"><div class="card mic-card">
      <div class="mic-wrap ${vm.recording || vm.simulating ? 'rec' : ''}"><span class="ring r1"></span><span class="ring r2"></span>
        <button class="mic ${vm.recording ? 'rec' : ''}" data-action="mic" ${voiceOff || vm.simulating || vm.verifying ? 'disabled' : ''} aria-pressed="${vm.recording}" aria-label="${micActionLabel}">
          ${icon(vm.recording ? 'stop' : 'mic', 36)}</button></div>
      <div class="mic-label ${vm.recording || vm.simulating ? 'live' : ''}" aria-live="polite">${esc(micLabel)}</div>
      ${vm.hasBundledSample ? `<button class="btn ghost sm sample-rec ${vm.simulating ? 'on' : ''}" data-action="play-sample" ${vm.verifying ? 'disabled' : ''}>${icon(vm.simulating ? 'stop' : 'play', 15)} ${vm.simulating ? 'Stop' : 'Use sample recording'}</button>` : ''}
      <div class="small mic-status" data-ref="mic-status" role="status" aria-live="polite">${vm.simulating ? 'Playing sample conversation...' : vm.recording ? 'Listening...' : voiceOff ? '' : esc(vm.speechHint)}</div>
      <canvas class="waveform" data-ref="wave" aria-hidden="true"></canvas>
      <span class="adapter">${esc(vm.adapterLabel)}</span>
    </div></div>
    <div class="col">
      ${renderMissing(vm.template, rec, { speakingKey: vm.speakingKey, tts: vm.ttsAvailable })}
      ${messageList(vm.messages)}
      <div class="card"><div class="card-head"><h2>Conversation transcript</h2><span class="badge saved" data-ref="saved">${esc(vm.savedLabel)}</span></div>
        ${vm.samples.length ? `<div class="samples"><span class="small">Or paste a sample without extracting:</span>${samples}</div>` : ''}
        <textarea data-input="transcript" aria-label="Conversation transcript" placeholder="Speak, or type what the household said...">${esc(rec.transcript)}</textarea>
        <div class="card-actions"><button class="btn ghost" data-action="to-verify">Review answers</button>
          <button class="btn pri" data-action="extract" ${vm.verifying ? 'disabled' : ''}>${icon('bolt', 18)} ${vm.verifying ? 'Verifying...' : 'Extract all answers'}</button></div>
      </div>
    </div></div>`;
  return renderShell(vm, { title: 'Record conversation', sub: `${rec.record_id} · ${vm.template.name}`, body });
}

export function renderFieldInput(field, value, held) {
  if (field.type === 'enum' || field.type === 'amount') {
    return `<div class="opts" role="group" aria-label="${esc(field.label)}">${optionLabels(field)
      .map((o) => `<button class="opt ${o === value ? 'on' : ''}" data-action="opt" data-key="${esc(field.key)}" data-value="${esc(o)}" aria-pressed="${o === value}">${esc(o)}</button>`)
      .join('')}</div>`;
  }
  const common = `id="f_${esc(field.key)}" data-input="field" data-key="${esc(field.key)}" value="${esc(value)}" aria-label="${esc(field.label)}"`;
  // A free-text box: a date input can't receive dictated text.
  if (field.type === 'date') {
    return `<input id="f_${esc(field.key)}" data-input="field" data-key="${esc(field.key)}" value="${esc(held ?? formatDate(value))}" aria-label="${esc(field.label)}" type="text" maxlength="100" autocomplete="off" placeholder="DD/MM/YYYY, or tap the mic and say it" />`;
  }
  // type="text": a number input would silently discard dictated words before they can be converted.
  if (field.type === 'number') return `<input ${common} type="text" inputmode="numeric" maxlength="100" placeholder="Enter number" />`;
  return `<input ${common} maxlength="300" placeholder="Type or use mic" />`;
}

function answerSource(record, key) {
  const source = record.meta?.[key]?.source;
  if (source) return source;
  const audit = record.audit || [];
  for (let i = audit.length - 1; i >= 0; i--) {
    if (audit[i].type === 'field_changed' && audit[i].field === key) return audit[i].source;
  }
  return '';
}

export function renderVerify(vm) {
  const rec = vm.record;
  const correction = Boolean(rec.correction_started_at);
  const active = activeFields(vm.template, rec.values);
  const fieldNumbers = new Map(active.map((field, index) => [field.key, index + 1]));
  const flaggedKeys = new Set(checkRecord(rec, vm.template).flagged.map((field) => field.key));
  const flagged = active.filter((field) => flaggedKeys.has(field.key) && !isEmpty(rec.values[field.key]));
  const unanswered = active.filter((field) => isEmpty(rec.values[field.key]));
  const autoFilled = active.filter((field) => {
    const meta = rec.meta?.[field.key];
    return !isEmpty(rec.values[field.key]) && !flaggedKeys.has(field.key) && !meta?.manual
      && ['voice', 'llm', 'local'].includes(answerSource(rec, field.key));
  });
  const autoFilledKeys = new Set(autoFilled.map((field) => field.key));
  const otherAnswers = active.filter((field) => !isEmpty(rec.values[field.key])
    && !flaggedKeys.has(field.key) && !autoFilledKeys.has(field.key));
  const renderField = (f) => {
    const val = rec.values[f.key];
    const isRecording = rec.fieldRecording === f.key;
    const isFlagged = flaggedKeys.has(f.key);
    const prompt = promptFor(f, vm.settings.lang);
    return `<article class="card field ${isEmpty(val) ? 'empty' : ''} ${isFlagged ? 'flagged' : ''}" aria-labelledby="field_${esc(f.key)}">
      <div class="f-top"><span class="f-num">${fieldNumbers.get(f.key)}</span>
        <div class="f-lbl"><b id="field_${esc(f.key)}">${esc(f.label)}</b><small>${esc(f.hi)}</small>${f.required ? '<span class="required-tag">Required</span>' : ''}${isFollowUp(f) ? `<span class="followup-tag" title="Shown because of an earlier answer">Follow-up</span>` : ''}${isFlagged ? '<span class="review-tag">Check answer</span>' : ''}</div>
        <div class="field-tools">${confidenceBadge(rec.meta?.[f.key])}
          ${vm.ttsAvailable ? speakButton(f.key, f.label, vm.speakingKey, 'field-speak') : ''}
          <button class="fmic ${isRecording ? 'rec' : ''}" data-action="field-mic" data-key="${esc(f.key)}" aria-label="Re-speak ${esc(f.label)}" title="Re-speak this answer">${icon(isRecording ? 'stop' : 'mic', 17)}</button>
        </div></div>
      <div class="f-ask" lang="${esc(prompt.lang)}">${esc(prompt.text)}</div>
      ${f.type === 'date' ? renderFieldInput(f, val, vm.heldAnswers?.[f.key]) : renderFieldInput(f, vm.heldAnswers?.[f.key] ?? val)}</article>`;
  };
  const groups = [
    { id: 'flagged', title: 'Flagged answers', fields: flagged, empty: 'No answers flagged for review.' },
    { id: 'unanswered', title: 'Unanswered questions', fields: unanswered, empty: 'All active questions have an answer.' },
    { id: 'other', title: 'Other saved answers', fields: otherAnswers },
    { id: 'auto-filled', title: 'Auto-filled answers', fields: autoFilled },
  ].filter((group) => group.fields.length || group.empty);
  const fields = groups.map((group) => `<section class="verify-section ${group.id}" aria-labelledby="verify-${group.id}">
    <div class="verify-section-head"><h2 id="verify-${group.id}">${group.title}</h2><span class="verify-count">${group.fields.length}</span></div>
    ${group.fields.length ? `<div class="fields">${group.fields.map(renderField).join('')}</div>` : `<p class="verify-empty">${group.empty}</p>`}
  </section>`).join('');
  const body = `<div class="grid ver-grid">
    <div class="verify-groups">${fields}</div>
    <div class="col sticky">
      ${renderMissing(vm.template, rec, { speakingKey: vm.speakingKey, tts: vm.ttsAvailable })}
      ${messageList(vm.messages.filter((m) => m.kind !== 'info'))}
      <div class="card"><div class="card-head"><h2>Review</h2><span class="badge saved" data-ref="saved">${esc(vm.savedLabel)}</span></div>
        <div class="small" style="margin-top:14px">${correction ? 'Update the flagged answers below. This correction keeps the original survey ID and audit history.' : 'Click an option, type a value, or use the mic on any question to re-speak it. Every change is saved on the device.'}</div>
        <button class="btn pri" data-action="to-submit">${correction ? 'Review update' : 'Confirm answers'} ${icon('arrow', 18)}</button>
        <button class="btn ghost" data-action="to-capture">${icon('back', 18)} Back to recordings</button>
      </div></div></div>`;
  return renderShell(vm, { title: correction ? 'Update flagged survey' : 'Verify answers', sub: `${rec.record_id} · ${vm.template.name}`, body });
}

export function renderSubmit(vm) {
  const rec = vm.record;
  const t = vm.template;
  const correction = Boolean(rec.correction_started_at);
  const asked = activeFields(t, rec.values);
  const missing = asked.filter((f) => isEmpty(rec.values[f.key]));
  const c = vm.completed;
  if (c && c.id === rec.record_id) {
    const ok = c.status === SYNC_STATUS.synced;
    const body = `<div class="card done-card">
      <div class="done-ic ${ok ? 'ok' : 'q'}">${icon(ok ? 'check' : 'inbox', 40)}</div>
      <h2>${correction ? (ok ? 'Correction synced' : 'Correction queued offline') : (ok ? 'Synced to server' : 'Saved in offline queue')}</h2>
      <p class="small" style="margin-top:14px">${correction
        ? (ok ? 'The existing survey was updated using the same record ID.' : 'Your update is safe on this device and will sync automatically when the network returns.')
        : (ok ? 'Local copy cleared to save device storage.' : 'Will sync automatically when the network returns, or use "Sync all now" on the dashboard.')}</p>
      ${c.note ? message({ kind: 'warn', en: c.note }) : ''}
      <div class="row"><button class="btn ghost" data-action="home">${icon('home', 18)} Dashboard</button><button class="btn pri" data-action="next">${icon('plus', 18)} Start next household</button></div></div>`;
    return renderShell(vm, { title: correction ? 'Correction complete' : 'Household complete', sub: `${rec.record_id} · ${t.name}`, body });
  }
  const rows = asked
    .map((f) => `<div class="sum-row"><span>${esc(f.label)}${f.required && isEmpty(rec.values[f.key]) ? ' <span class="required-tag">Required</span>' : ''}</span><b class="${isEmpty(rec.values[f.key]) ? 'mut' : ''}">${isEmpty(rec.values[f.key]) ? 'Not answered' : esc(f.type === 'date' ? formatDate(rec.values[f.key]) : rec.values[f.key])}</b></div>`)
    .join('');
  const blocking = missingRequired(t, rec.values);
  let status = message({ kind: 'ok', en: 'All answers ready to submit.', hi: 'सभी जवाब तैयार हैं' });
  if (blocking.length) {
    status = message({ kind: 'warn', en: `Answer all required questions to submit. ${blocking.length} missing: ${blocking.map((f) => f.label).join(', ')}.`, hi: 'सभी ज़रूरी सवालों के जवाब दें' });
  } else if (missing.length) {
    status = message({ kind: 'warn', en: `${missing.length} optional question(s) still empty: ${missing.map((f) => f.label).join(', ')}. You can still complete.`, hi: 'कुछ सवाल अभी खाली हैं' });
  }
  const body = `<div class="grid sub-grid">
    <div class="card"><div class="card-head"><h2>Answers</h2><span class="small">${asked.length - missing.length}/${asked.length} answered</span></div>${rows}</div>
    <div class="col sticky">
      <div class="card"><h2>${correction ? 'Update household' : 'Complete household'}</h2>
        ${status}
        <div class="small" style="margin-bottom:14px">${correction
          ? 'Your update will replace the previous answers while keeping this survey ID and its audit history.'
          : (vm.online ? 'You are online: the survey will sync right away and the local copy will be cleared.' : 'You are offline: the survey goes to the offline queue and syncs when the network returns.')}</div>
        <div class="submit-actions"><button class="btn pri" data-action="complete" ${vm.submitting || blocking.length ? 'disabled' : ''}>${icon('check', 20)} ${correction ? (vm.online ? 'Update & sync' : 'Queue update offline') : (vm.online ? 'Complete & sync' : 'Complete (queue offline)')}</button>
          <button class="btn ghost" data-action="to-verify">${icon('back', 18)} Edit answers</button></div>
      </div>
      <div class="card"><div class="card-head"><h2>Change history</h2><span class="small">${(rec.audit || []).length} entries</span></div>${renderAuditTimeline(rec.audit, t, { limit: 8 })}</div>
    </div></div>`;
  return renderShell(vm, { title: 'Submit & queue', sub: `${rec.record_id} · ${t.name}`, body });
}

export function renderLeaveDialog(vm) {
  return `<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="leave-title">
    <div class="sheet-ic">${icon('save', 28)}</div>
    <h3 id="leave-title">Survey saved safely on phone</h3>
    <p class="small" style="margin:8px 0 6px">Leave this household or continue recording?</p>
    <button class="btn pri" data-action="dialog-stay">${icon('mic', 20)} Continue recording</button>
    <button class="btn ghost" data-action="dialog-leave">Leave household (keep draft)</button></div></div>`;
}