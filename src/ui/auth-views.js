
import { escapeHtml as esc } from '../lib/html.js';
import { icon } from './icons.js';

function authPage(title, sub, body) {
  return `<div class="auth-page"><div class="auth-card">
    <div class="brand auth-brand"><div class="logo">VS</div><div><b>VaniSurvey</b><small>Voice-first field surveys</small></div></div>
    <h1>${esc(title)}</h1><p class="small">${esc(sub)}</p>${body}
    <p class="auth-note small">${icon('shield', 14)} Prototype: accounts and PINs are stored only on this device (PINs are hashed). Production must sign in against the server.</p>
  </div></div>`;
}

const errorBox = (msg) => (msg ? `<div class="msg warn" role="alert">${icon('alert', 16)}<div>${esc(msg)}</div></div>` : '');

export function renderSetup(vm) {
  const s = vm.auth;
  const demo = s.demoAccounts
    ? `<div class="msg ok" role="status">${icon('check', 16)}<div>Demo accounts created:<br>
        <b>SUP-001</b> · PIN <b>1234</b> (supervisor)<br><b>ASHA-0423</b> · PIN <b>1111</b> (enumerator)</div></div>
        <button class="btn pri" data-action="to-login">Continue to sign in</button>`
    : '';
  const body = demo || `${errorBox(s.error)}
    <form data-form="setup" class="auth-form" autocomplete="off">
      <label class="lbl" for="su-name">Your name</label><input id="su-name" name="name" maxlength="40" required />
      <label class="lbl" for="su-id">Supervisor ID</label><input id="su-id" name="id" maxlength="20" placeholder="e.g. SUP-001" required />
      <label class="lbl" for="su-pin">PIN (4-6 digits)</label><input id="su-pin" name="pin" type="password" inputmode="numeric" pattern="\\d{4,6}" maxlength="6" required />
      <label class="lbl" for="su-pin2">Repeat PIN</label><input id="su-pin2" name="pin2" type="password" inputmode="numeric" maxlength="6" required />
      <button class="btn pri" type="submit" ${s.busy ? 'disabled' : ''}>${icon('shield', 16)} Create supervisor account</button>
    </form>
    <div class="auth-or"><span>or</span></div>
    <button class="btn ghost" data-action="setup-demo" ${s.busy ? 'disabled' : ''}>Use demo accounts</button>`;
  return authPage('Set up this device', 'The first account is the supervisor, who can then add enumerators.', body);
}

export function renderLogin(vm) {
  const s = vm.auth;
  const hint = s.demoHint ? `<div class="small demo-hint">Demo: <b>SUP-001</b> / 1234 (supervisor) · <b>ASHA-0423</b> / 1111 (enumerator)</div>` : '';
  const body = `${errorBox(s.error)}
    <form data-form="login" class="auth-form" autocomplete="off">
      <label class="lbl" for="li-id">User ID</label><input id="li-id" name="id" maxlength="20" value="${esc(s.lastId || '')}" required />
      <label class="lbl" for="li-pin">PIN</label><input id="li-pin" name="pin" type="password" inputmode="numeric" maxlength="6" required />
      <button class="btn pri" type="submit" ${s.busy ? 'disabled' : ''}>${s.busy ? 'Checking...' : 'Sign in'}</button>
    </form>${hint}`;
  return authPage('Sign in', 'Enter your ID and PIN to start your shift.', body);
}
