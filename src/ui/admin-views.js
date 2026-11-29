
import { escapeHtml as esc } from '../lib/html.js';
import { icon, templateIcon } from './icons.js';
import { renderShell } from './views.js';

const TABS = [['supervisor', 'Dashboard'], ['supervisor-forms', 'Survey forms'], ['supervisor-team', 'Team']];

/** Tab row shared by the supervisor pages. */
export function renderSupervisorTabs(screen) {
  return `<div class="tabs" role="tablist">${TABS.map(([id, label]) => `<button class="tab ${screen === id ? 'on' : ''}" role="tab" aria-selected="${screen === id}" data-action="sup-tab" data-tab="${id}">${esc(label)}</button>`).join('')}</div>`;
}

const typeLabel = { text: 'Text', summary: 'Free text', number: 'Number', enum: 'Choice', amount: 'Amount' };

function importResult(result) {
  if (!result) return '';
  if (result.error) return `<div class="msg warn" role="alert">${icon('alert', 18)}<div>${esc(result.error)}</div></div>`;
  const t = result.template;
  const follow = t.fields.filter((f) => f.relevant).length;
  const rows = t.fields.map((f) => `<tr><td><b>${esc(f.label)}</b><small class="block">${esc(f.key)}</small></td><td>${esc(typeLabel[f.type] || f.type)}</td><td>${f.relevant ? `<code>${esc(f.relevant)}</code>` : '—'}</td></tr>`).join('');
  return `<div class="msg ok" role="status">${icon('check', 18)}<div>Imported "<b>${esc(t.name)}</b>"<span class="small"> (version ${esc(t.version)})</span>. Enumerators can now pick it on their dashboard.
    <div class="small">${t.fields.length} questions · ${follow} follow-up${follow === 1 ? '' : 's'} · ID prefix <code>${esc(t.prefix)}</code>.</div>
    ${result.warnings.length ? `<div class="msg warn" style="margin-top:10px">${icon('alert', 18)}<div>${result.warnings.length} note${result.warnings.length === 1 ? '' : 's'}<ul class="num-list">${result.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div></div>` : ''}
    <table class="tbl" style="margin-top:12px"><thead><tr><th>Question</th><th>Type</th><th>Shows when</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

export function renderSupervisorForms(vm) {
  const a = vm.admin;
  const list = vm.allTemplates.map((t) => {
    const [ic, fg, bg] = templateIcon(t.id);
    const follow = t.fields.filter((f) => f.relevant).length;
    return `<tr><td class="form-name" data-label="Form"><span class="avatar" style="color:${fg};background:${bg}">${icon(ic, 18)}</span><span><b>${esc(t.name)}</b><small class="block">${esc(t.id)}</small></span></td>
      <td class="num" data-label="Questions">${t.fields.length}</td><td class="num" data-label="Follow-ups">${follow}</td><td data-label="Source">${t.imported ? `Imported v${esc(t.version)}` : 'Built-in'}</td>
      <td class="num${t.imported ? '' : ' no-action'}" data-label="Action">${t.imported ? `<button class="btn ghost sm" data-action="form-archive" data-id="${esc(t.id)}">Remove</button>` : ''}</td></tr>`;
  }).join('');
  const body = `${renderSupervisorTabs(vm.screen)}
    <div class="grid sub-grid">
      <div class="col">
        <div class="card"><h2>Import an XLSForm</h2>
          <p class="small">Upload a form built for ODK, KoboToolbox or SurveyCTO (<code>.xlsx</code>), or the same sheets as <code>.json</code>. Supported: text, integer, decimal, select_one, groups, <code>relevant</code> follow-ups, <code>constraint</code> rules and <code>label::Hindi</code>, which becomes the question that is read aloud.</p>
          <label class="file-drop ${a.importing ? 'busy' : ''}">${icon('doc', 22)}<span>${a.importing ? 'Reading form...' : 'Choose form file (.xlsx or .json)'}</span>
            <input type="file" accept=".xlsx,.json" data-input="form-file" ${a.importing ? 'disabled' : ''} /></label>
          <button class="btn ghost sm" data-action="form-example" style="margin-top:12px">${icon('arrow', 15)} Download example form (.xlsx)</button>
          <details class="viz-table"><summary>Optional VaniSurvey columns</summary><ul class="small warn-list">
            <li><code>vani::synonyms</code> on <code>choices</code>: extra spoken words for an option, separated by <code>|</code></li>
            <li><code>vani::cues</code> on number questions: words spoken next to the number (e.g. <code>log|members</code>)</li>
            <li><code>vani::keywords</code> on text questions: words that mark the answer in a conversation</li>
            <li><code>vani::prefix</code> and <code>vani::sample</code> on <code>settings</code>: record ID prefix and a sample conversation</li></ul></details>
        </div>
        ${importResult(a.importResult)}
      </div>
      <div class="card"><div class="card-head"><h2>Survey forms on this device</h2></div>
        <table class="tbl forms-table"><thead><tr><th>Form</th><th class="num">Questions</th><th class="num">Follow-ups</th><th>Source</th><th></th></tr></thead><tbody>${list}</tbody></table>
      </div>
    </div>`;
  return renderShell(vm, { title: 'Survey forms', sub: 'Import XLSForms with follow-up questions', body });
}

export function renderSupervisorTeam(vm) {
  const a = vm.admin;
  const rows = vm.users.map((u) => `<tr><td data-label="ID"><code>${esc(u.id)}</code></td><td data-label="Name">${esc(u.name)}</td><td data-label="Role"><span class="role-tag ${esc(u.role)}">${esc(u.role)}</span></td>
    <td data-label="Action">${u.id === vm.user.id ? '<span class="small">You</span>' : `<button class="btn ghost sm" data-action="team-remove" data-id="${esc(u.id)}">Remove</button>`}</td></tr>`).join('');
  const body = `${renderSupervisorTabs(vm.screen)}
    <div class="grid sub-grid">
      <div class="card"><div class="card-head"><h2>People on this device</h2><span class="small">${vm.users.length}</span></div>
        <table class="tbl team-table"><thead><tr><th>ID</th><th>Name</th><th>Role</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      </div>
      <div class="card"><h2>Add a person</h2>
        ${a.teamError ? `<div class="msg warn" role="alert" style="margin-top:10px">${icon('alert', 18)}<div>${esc(a.teamError)}</div></div>` : ''}
        <form data-form="add-user" class="auth-form" autocomplete="off">
          <label class="lbl" for="tm-name">Name</label><input id="tm-name" name="name" maxlength="40" required />
          <label class="lbl" for="tm-id">User ID</label><input id="tm-id" name="id" maxlength="20" placeholder="e.g. ASHA-0517" required />
          <label class="lbl" for="tm-role">Role</label><select id="tm-role" name="role"><option value="enumerator">Enumerator</option><option value="supervisor">Supervisor</option></select>
          <label class="lbl" for="tm-pin">Starting PIN (4-6 digits)</label><input id="tm-pin" name="pin" type="password" inputmode="numeric" maxlength="6" required />
          <button class="btn pri" type="submit" ${a.busy ? 'disabled' : ''}>${icon('plus', 16)} Add person</button>
        </form>
      </div>
    </div>`;
  return renderShell(vm, { title: 'Team', sub: 'Who can sign in on this device', body });
}