
import { renderCapture, renderDrafts, renderHome, renderSubmit, renderVerify } from './views.js';
import { renderEnumeratorFlagged, renderSupervisor, renderSupervisorFlagged, renderSupervisorRecord } from './supervisor-views.js';
import { renderSupervisorForms, renderSupervisorTeam } from './admin-views.js';
import { renderLogin, renderSetup } from './auth-views.js';

const SURVEY_SCREENS = { capture: renderCapture, verify: renderVerify, submit: renderSubmit };
const SIGNED_IN_SCREENS = {
  home: renderHome,
  drafts: renderDrafts,
  supervisor: renderSupervisor,
  'supervisor-flagged': renderSupervisorFlagged,
  'enumerator-flagged': renderEnumeratorFlagged,
  'supervisor-record': renderSupervisorRecord,
  'supervisor-forms': renderSupervisorForms,
  'supervisor-team': renderSupervisorTeam,
};

/** Renders the current screen. Nothing but setup/sign-in renders without a user; unknown screens fall back to the dashboard. */
export function renderScreen(vm) {
  if (vm.screen === 'setup') return renderSetup(vm);
  if (vm.screen === 'login' || !vm.user) return renderLogin(vm);
  if (vm.screen.startsWith('supervisor') && vm.user.role !== 'supervisor') return renderHome(vm);
  if (vm.screen === 'enumerator-flagged' && vm.user.role !== 'enumerator') return renderHome(vm);
  if (SURVEY_SCREENS[vm.screen]) return vm.record ? SURVEY_SCREENS[vm.screen](vm) : renderHome(vm);
  return (SIGNED_IN_SCREENS[vm.screen] || renderHome)(vm);
}
