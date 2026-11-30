// Generated with qStack
import { SAMPLES, getTemplate, listTemplates, optionLabels } from '../config/templates.js';
import { EXAMPLE_FORM, importFormFile } from '../core/xlsform.js';
import { writeXlsx } from '../core/xlsx.js';
import { ROLES } from '../data/auth.js';
import { extractAll } from '../core/extractor.js';
import { buildFeedback, checkRecord, runVerificationLoop, verifyWithAgent } from '../core/verifier.js';
import { SYNC_STATUS, newDraft, toSyncedSummary } from '../data/records.js';
import { generateDemoDraft, generateDemoRecords } from '../data/supervisor.js';
import { StorageError, ValidationError, toUserMessage } from '../lib/errors.js';
import { isEmpty } from '../lib/html.js';
import { WISPR_FIELD_HINT, WISPR_HINT, pickAdapter, speechErrorMessage, speechUnavailableReason } from '../speech/adapters.js';
import { extractRemote } from '../core/remote-extractor.js';
import { formatDate, parseDate } from '../core/dates.js';
import { convertToEnglish, needsEnglish, parseEnglishNumber, translateEndpoint } from '../core/translate.js';
import { createBrowserTranslator } from '../core/browser-translate.js';
import { renderLeaveDialog, renderMissing } from './views.js';
import { renderScreen } from './screens.js';
import { promptFor } from '../config/prompts.js';
import { createSpeaker } from '../speech/tts.js';
import { AUDIT_TYPES, appendAudit, auditEntry, diffValues } from '../core/audit.js';
import { buildSupervisorReport, flagRecord, recordMetrics } from '../core/analytics.js';
import { activeFields, pruneIrrelevant, missingRequired } from '../core/relevance.js';

const SAVE_DEBOUNCE_MS = 250;
const TOAST_MS = 2800;
const MAX_TEXT_LENGTH = 300;
const WAVE_BARS = 48;

/**
 * Wires state, rendering and user actions for the VaniSurvey web console.
 * All side-effecting dependencies are injected so the controller can run against fakes.
 * @param {{ root: HTMLElement, overlay: HTMLElement, win: Window, repo: object, settings: object, syncService: object,
 *   speech: { SR?: Function, webSpeech: object, adapters: object[] }, isOnline: () => boolean, logger: object,
 *   fetchImpl?: Function, storageWarning?: string, now?: () => number }} deps
 */
export function createApp({ root, overlay, win, repo, settings, syncService, supervisorSource,
  auth, templateStore, speech, tts = createSpeaker(), isOnline, logger, fetchImpl, defaultEndpoint = '', storageWarning = '', now = Date.now }) {
  const doc = win.document;
  const state = {
    screen: 'home',
    record: null,
    recording: false,
    messages: [],
    savedAt: null,
    verifying: false,
    submitting: false,
    syncing: false,
    modal: null,
    today: [],
    drafts: [], // the signed-in user's unfinished surveys, most recently saved first
    draftCount: 0,
    fieldRecording: null,
    completed: null,
    storageWarning,
    leaveTarget: 'home',
    speakingKey: null,
    user: null,
    simulating: false,
    sampleIndex: {},
    auth: { error: '', busy: false, demoAccounts: null, lastId: '' },
    admin: { importResult: null, importing: false, teamError: '', busy: false },
    supervisor: { days: 7, templateId: 'all', enumeratorId: 'all', report: null, loading: false, error: '', detail: null, detailMetrics: null, detailFlags: [] },
    enumeratorFlagged: { items: [], loading: false, error: '' },
  };
  let saveTimer = null;
  const CONVERT_DELAY_MS = 1500; // Wispr Flow inserts its text in one go; wait until input settles
  const conversions = new Map(); // field key -> pending or running translation of a dictated answer
  const browserTranslator = createBrowserTranslator({ Translator: win.Translator, LanguageDetector: win.LanguageDetector, logger });
  const dateDrafts = new Map(); // "recordId:key" -> date text as typed, so a redraw never wipes unfinished input
  let waveFrame = 0;
  let toastTimer = null;

  const actor = () => (state.user ? `${state.user.id} ${state.user.name}` : 'unassigned');
  const ownsRecord = (record) => state.user?.role === ROLES.enumerator
    && (record.enumerator_id || '').trim().split(/\s+/)[0] === state.user.id;
  const audit = (rec, entries) => {
    rec.audit = appendAudit(rec.audit, entries);
  };
  const template = () => getTemplate(state.record ? state.record.survey_template_id : settings.get().templateId);
  const activeAdapter = () => pickAdapter(speech.adapters, settings.get().adapter);
  /** Sarvam extraction endpoint: the supervisor's override, else this server's /api/extract proxy. */
  const extractEndpoint = () => settings.get().llmEndpoint || defaultEndpoint;
  const speechHint = () => speechUnavailableReason({ SpeechRecognition: speech.SR, secureContext: win.isSecureContext, online: isOnline() });
  const $ = (sel) => root.querySelector(sel);
  const SARVAM_KEY_WARNING = 'Sarvam API key is missing. Local extraction will be used; results may be incomplete. Set SARVAM_API_KEY in the backend configuration.';

  async function sarvamKeyMissing() {
    if (settings.get().llmEndpoint || !fetchImpl) return false;
    try {
      const base = new URL(defaultEndpoint || '/api/extract', win.location.origin);
      const endpoint = new URL('/health', base).toString();
      const response = await fetchImpl(endpoint, { method: 'GET', cache: 'no-store' });
      if (!response.ok) {
        logger.warn('extract.health_check_failed', { status: response.status });
        return false;
      }
      const health = await response.json();
      return health?.sarvam_configured === false;
    } catch (err) {
      logger.warn('extract.health_check_failed', { error: err });
      return false;
    }
  }

  async function warnIfSarvamKeyMissing() {
    const missing = await sarvamKeyMissing();
    if (missing) toast(SARVAM_KEY_WARNING, 7000);
    return missing;
  }

  // ---------- feedback ----------
  function toast(text, ms = TOAST_MS) {
    let el = doc.querySelector('.toast');
    if (!el) {
      el = doc.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      doc.body.appendChild(el);
    }
    el.textContent = text;
    win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(() => el.remove(), ms);
  }

  function handleError(err, event, context = {}) {
    logger.error(event, { ...context, error: err });
    if (err instanceof StorageError) state.storageWarning = err.userMessage;
    toast(toUserMessage(err), 5000);
  }

  // ---------- persistence ----------
  async function persist() {
    const rec = state.record;
    if (!rec || rec.sync_status !== SYNC_STATUS.draft) return;
    try {
      const saved = await repo.saveDraft(rec);
      rec.updated_at = saved.updated_at;
      if (settings.get().lastDraftId !== rec.record_id) settings.update({ lastDraftId: rec.record_id });
      state.savedAt = new Date(now());
      state.storageWarning = storageWarning;
      const label = $('[data-ref="saved"]');
      if (label) label.textContent = savedLabel();
    } catch (err) {
      handleError(err, 'record.save_failed', { recordId: rec.record_id });
    }
  }

  function saveSoon() {
    win.clearTimeout(saveTimer);
    saveTimer = win.setTimeout(() => void persist(), SAVE_DEBOUNCE_MS);
  }

  function saveNow() {
    win.clearTimeout(saveTimer);
    return persist();
  }

  const savedLabel = () =>
    state.savedAt ? `Saved locally ${state.savedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : '';

  const isMine = (record) => record.demo || (record.enumerator_id || 'unassigned') === actor();

  async function refreshDashboard() {
    try {
      const { today, drafts } = await repo.dashboard();
      state.today = today;
      state.drafts = drafts.filter(isMine).sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
      state.draftCount = state.drafts.length;
    } catch (err) {
      handleError(err, 'dashboard.load_failed');
    }
  }

  async function ensureDashboardDemoData() {
    try {
      const demoRecords = generateDemoRecords({ now: now() });
      const summaries = demoRecords
        .map((record) => toSyncedSummary(record, { now: record.server_received_at }));
      const added = await repo.seedDemoSummaries(summaries);
      const draftAdded = await repo.seedDemoDraft(generateDemoDraft({
        recordId: `DEMO-DRAFT-${state.user.id}`,
        enumeratorId: actor(),
        now: now(),
      }));
      const serverAdded = await supervisorSource.seedDemoRecords(demoRecords);
      if (added) logger.info('dashboard.demo_seeded', { count: added });
      if (draftAdded) logger.info('dashboard.demo_draft_seeded', { recordId: `DEMO-DRAFT-${state.user.id}` });
      if (serverAdded) logger.info('dashboard.demo_server_seeded', { count: serverAdded });
    } catch (err) {
      handleError(err, 'dashboard.demo_seed_failed');
    }
  }

  // ---------- rendering ----------
  function samples() {
    const t = template();
    const bundled = [...(SAMPLES[t.id] || []), ...(t.samples || [])].map((sample) => {
      const [label, text] = Array.isArray(sample) ? sample : [sample.label, sample.text];
      return { label, text, bundled: true };
    });
    const cached = settings.cachedPhrases().map((text, i) => ({ label: `Cached #${i + 1}`, text }));
    return [...bundled, ...cached];
  }

  function viewModel() {
    const adapter = activeAdapter();
    return {
      screen: state.screen,
      record: state.record,
      template: template(),
      templates: listTemplates(),
      allTemplates: listTemplates(),
      user: state.user,
      auth: { ...state.auth, demoHint: auth.listUsers().some((u) => u.id === 'SUP-001') },
      admin: state.admin,
      users: state.user?.role === ROLES.supervisor ? auth.listUsers() : [],
      simulating: state.simulating,
      hasBundledSample: Boolean(state.record) && samples().some((s) => s.bundled),
      templateOf: getTemplate,
      recording: state.recording,
      messages: state.messages,
      verifying: state.verifying,
      submitting: state.submitting,
      syncing: state.syncing,
      fieldRecording: state.fieldRecording,
      heldAnswers: heldAnswers(),
      completed: state.completed,
      savedLabel: savedLabel(),
      online: isOnline(),
      settings: settings.get(),
      nextId: settings.peekRecordId(),
      today: state.today,
      drafts: state.drafts,
      draftCount: state.draftCount,
      adapterOptions: speech.adapters.map((a) => ({ id: a.id, label: a.label, available: a.available() })),
      adapterId: adapter.id,
      adapterLabel: adapter.label,
      speechHint: adapter.id === 'wispr' ? WISPR_HINT
        : adapter.id === 'manual' ? 'Manual input selected. Type below or tap a cached phrase.'
          : adapter.id === 'webspeech' ? speechHint() : '',
      samples: samples(),
      storageWarning: state.storageWarning,
      supervisor: state.supervisor,
      enumeratorFlagged: state.enumeratorFlagged,
      speakingKey: state.speakingKey,
      ttsAvailable: tts.available(),
      now: new Date(now()),
    };
  }

  function render() {
    const active = doc.activeElement;
    const focus = active?.dataset?.input ? { input: active.dataset.input, key: active.dataset.key, start: active.selectionStart, end: active.selectionEnd } : null;
    root.innerHTML = renderScreen(viewModel());
    overlay.innerHTML = state.modal === 'leave' ? renderLeaveDialog() : '';
    if (focus) {
      const sel = `[data-input="${focus.input}"]${focus.key ? `[data-key="${focus.key}"]` : ''}`;
      const el = root.querySelector(sel);
      if (el) {
        el.focus();
        if (typeof focus.start === 'number' && el.setSelectionRange) el.setSelectionRange(focus.start, focus.end);
      }
    }
    drawWave();
  }

  function refreshMissing() {
    const panel = $('[data-ref="missing"]');
    if (panel && state.record) panel.outerHTML = renderMissing(template(), state.record, { speakingKey: state.speakingKey, tts: tts.available() });
  }

  function drawWave() {
    win.cancelAnimationFrame(waveFrame);
    const frame = () => {
      const canvas = $('[data-ref="wave"]');
      const ctx = canvas?.getContext?.('2d');
      if (!ctx) return;
      canvas.width = canvas.clientWidth * 2;
      canvas.height = 120;
      const live = state.recording || state.simulating;
      ctx.fillStyle = live ? '#0d7a5f' : '#d5ddd9';
      const w = canvas.width / WAVE_BARS;
      for (let i = 0; i < WAVE_BARS; i++) {
        const level = live ? Math.abs(Math.sin(now() / 180 + i * 0.6)) * (0.4 + Math.random() * 0.6) : 0.07;
        const h = Math.max(6, level * 110);
        ctx.fillRect(i * w + 2, (120 - h) / 2, w - 4, h);
      }
      if (live) waveFrame = win.requestAnimationFrame(frame);
    };
    frame();
  }

  function setMicStatus(text) {
    const el = $('[data-ref="mic-status"]');
    if (el) el.textContent = text;
  }

  // ---------- navigation ----------
  function go(screen) {
    stopSpeaking();
    if (screen !== 'home' && state.screen === 'home') win.history.pushState({ vs: 1 }, '');
    state.screen = screen;
    if (screen !== 'capture') state.messages = state.messages.filter((m) => m.kind !== 'info');
    render();
    win.scrollTo(0, 0);
  }

  const isCompleted = () => state.completed && state.record && state.completed.id === state.record.record_id;

  function openLeaveDialog(target = 'home') {
    state.leaveTarget = target;
    state.modal = 'leave';
    render();
  }

  async function goHome() {
    stopSpeaking();
    stopRecording();
    await saveNow();
    state.record = null;
    state.modal = null;
    state.completed = null;
    state.messages = [];
    state.screen = 'home';
    await refreshDashboard();
    render();
  }

  async function openDrafts() {
    state.screen = 'drafts';
    await refreshDashboard();
    render();
    win.scrollTo(0, 0);
  }

  async function startNewSurvey() {
    stopRecording();
    await saveNow();
    state.record = newDraft({ recordId: settings.nextRecordId(), templateId: settings.get().templateId, enumeratorId: actor(), now: now() });
    state.messages = [];
    state.savedAt = null;
    state.completed = null;
    state.modal = null;
    await saveNow();
    logger.info('survey.started', { recordId: state.record.record_id, templateId: state.record.survey_template_id });
    go('capture');
  }

  async function resumeDraft(id = settings.get().lastDraftId) {
    const record = id && (await repo.get(id));
    if (!record || record.sync_status !== SYNC_STATUS.draft || !isMine(record)) {
      toast('That draft is no longer on this device.');
      await refreshDashboard();
      render();
      return;
    }
    if (state.user?.role !== ROLES.supervisor && (record.enumerator_id || 'unassigned') !== actor()) {
      toast('You can only resume drafts saved under your account.');
      return;
    }
    settings.update({ lastDraftId: record.record_id });
    state.record = record;
    state.completed = null;
    state.savedAt = record.updated_at ? new Date(record.updated_at) : null; // not another survey's save time
    state.messages = [{ kind: 'info', en: `Resumed ${record.record_id}. Nothing was lost.`, hi: 'पिछला सर्वे वापस खुला, कुछ नहीं खोया।' }];
    go(Object.values(record.values).some((v) => !isEmpty(v)) ? 'verify' : 'capture');
  }

  // ---------- field edits ----------
  function coerceFieldValue(field, raw) {
    if (field.type === 'number') {
      if (raw === '' || raw === null || raw === undefined) return '';
      const n = Number(raw);
      return Number.isFinite(n) ? n : '';
    }
    if (field.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
    if (field.type === 'enum' || field.type === 'amount') {
      if (!optionLabels(field).includes(raw)) throw new ValidationError(`Invalid option for ${field.key}`);
      return raw;
    }
    return String(raw ?? '').slice(0, MAX_TEXT_LENGTH);
  }

  function setFieldValue(key, raw, meta = { confidence: 1, source: 'typed' }, note) {
    const field = template().fields.find((f) => f.key === key);
    if (!field || !state.record) return;
    const from = state.record.values[key];
    const to = coerceFieldValue(field, raw);
    state.record.values[key] = to;
    state.record.meta[key] = meta;
    audit(state.record, [auditEntry({ type: AUDIT_TYPES.fieldChanged, at: now(), actor: actor(), field: key, from, to, source: meta.source, note })]);
    saveSoon();
  }

  // ---------- translating dictated answers ----------
  const draftKey = (rec, key) => `${rec.record_id}:${key}`;
  const dateDraft = (rec, key) => dateDrafts.get(draftKey(rec, key));

  /** Text to keep in an input while the stored value can't show it yet (number being converted, date being entered). */
  function heldAnswers() {
    const rec = state.record;
    if (!rec) return {};
    const held = Object.fromEntries([...conversions].filter(([, j]) => j.rec === rec && j.isNumber).map(([k, j]) => [k, j.raw]));
    for (const f of template().fields) {
      if (f.type === 'date' && dateDraft(rec, f.key) !== undefined) held[f.key] = dateDraft(rec, f.key);
    }
    return held;
  }

  /** On leaving a date box: show a readable date as DD/MM/YYYY, otherwise keep the text and say what's needed. */
  function settleDate(key) {
    const rec = state.record;
    const raw = dateDraft(rec, key);
    if (raw === undefined || conversions.has(key)) return;
    if (rec.values[key] || !raw.trim()) dateDrafts.delete(draftKey(rec, key));
    else toast('Use DD/MM/YYYY, for example 05/03/1990.', 5000);
  }

  function dropConversion(key) {
    win.clearTimeout(conversions.get(key)?.timer);
    conversions.delete(key);
  }

  /** Called on every edit of a text or number input. Decides whether the new text must be converted to English. */
  function onFieldTyped(key, raw) {
    const field = template().fields.find((f) => f.key === key);
    if (!field) return;
    const dictated = state.dictatingKey === key || Boolean(conversions.get(key)?.dictated);
    dropConversion(key); // a newer edit makes any pending or running conversion stale
    const text = String(raw).trim();
    const isNumber = field.type === 'number';
    const isDate = field.type === 'date';
    let date = null;
    if (isDate) {
      date = parseDate(text);
      dateDrafts.set(draftKey(state.record, key), String(raw));
      if (date && state.dictatingKey === key) state.dictatingKey = null;
    }
    setFieldValue(key, isDate ? date || '' : raw);
    // Plain English typed by hand is never rewritten. Digits and separators are a date still being typed.
    let needed = isNumber ? !Number.isFinite(Number(text)) : dictated || needsEnglish(text);
    if (isDate) needed = !date && !/^[\d\s/.\-]*$/.test(text) && needed;
    if (!text || !needed) return;
    const job = { rec: state.record, field, raw: text, isNumber, isDate, dictated, promise: null, timer: null };
    job.timer = win.setTimeout(() => void runConversion(key), CONVERT_DELAY_MS);
    conversions.set(key, job);
  }

  function runConversion(key) {
    const job = conversions.get(key);
    if (!job) return Promise.resolve();
    if (job.promise) return job.promise;
    win.clearTimeout(job.timer);
    if (state.dictatingKey === key) state.dictatingKey = null;
    job.promise = convertAnswer(key, job);
    return job.promise;
  }

  async function convertAnswer(key, job) {
    const isStale = () => conversions.get(key) !== job || state.record !== job.rec;
    let english = null;
    let via = 'server';
    try {
      toast('Converting to English...');
      let accept;
      if (job.isNumber) accept = (out) => parseEnglishNumber(out) !== null;
      if (job.isDate) accept = (out) => parseDate(out) !== null;
      ({ text: english, via } = await convertToEnglish({ browser: browserTranslator, accept, online: isOnline(),
        endpoint: translateEndpoint(extractEndpoint()), text: job.raw, fieldType: job.field.type, fetchImpl }));
    } catch (err) {
      logger.warn('translate.failed', { recordId: job.rec.record_id, field: key, error: err });
    }
    if (isStale()) return;
    conversions.delete(key);
    let value = english;
    if (english !== null && job.isNumber) value = parseEnglishNumber(english);
    if (english !== null && job.isDate) value = parseDate(english);
    const original = `dictated: ${job.raw}`;
    // `manual` stops a later Extract from overwriting this answer.
    if (value !== null) {
      const source = via === 'browser' ? 'local' : 'server'; // the audit trail shows where it was converted
      setFieldValue(key, value, { confidence: 0.9, source, manual: true, converted: true }, original);
      if (job.isDate) dateDrafts.delete(draftKey(job.rec, key));
      toast(job.isDate ? `Date saved: ${formatDate(value)}` : `Saved in English: ${value}`);
    } else {
      // Keep the original words (a number field stays empty) and flag it for review.
      const isText = !job.isNumber && !job.isDate;
      job.rec.meta[key] = { confidence: 0.3, source: 'typed', manual: true, needsTranslation: isText };
      audit(job.rec, [auditEntry({ type: AUDIT_TYPES.fieldChanged, at: now(), actor: actor(), field: key,
        from: '', to: job.rec.values[key], source: 'rule', note: `not converted to English; ${original}` })]);
      saveSoon();
      let problem = "Couldn't convert to English. Kept your words and flagged it for review.";
      if (job.isNumber) problem = `Couldn't read a number from "${job.raw}". Type it in digits.`;
      if (job.isDate) problem = `Couldn't read a date from "${job.raw}". Use DD/MM/YYYY.`;
      toast(problem, 5000);
    }
    render();
  }

  /**
   * Before submitting: finish pending conversions, then convert any text still in another script
   * (including answers from the on-device extractor). Failures never block submission.
   * @returns {Promise<string[]>} labels of answers that are still not in English
   */
  async function finishConversions(rec) {
    await Promise.all([...conversions.keys()].map(runConversion));
    const remaining = () => activeFields(template(), rec.values)
      .filter((f) => (f.type === 'text' || f.type === 'summary') && needsEnglish(rec.values[f.key]));
    await Promise.all(remaining().map((f) => {
      conversions.set(f.key, { rec, field: f, raw: rec.values[f.key], isNumber: false, dictated: false, promise: null, timer: null });
      return runConversion(f.key);
    }));
    return remaining().map((f) => f.label);
  }

  // ---------- recording ----------
  function startRecording() {
    if (state.speakingKey) {
      stopSpeaking();
      render();
    }
    const adapter = activeAdapter();
    const hint = adapter.id === 'manual' ? 'Manual input selected in Settings. Type below or tap a cached phrase.'
      : adapter.id === 'wispr' ? WISPR_HINT
        : adapter.id === 'webspeech' ? speechHint() : '';
    if (hint) {
      const kind = adapter.id === 'wispr' ? 'info' : 'warn';
      state.messages = [{ kind, mic: true, en: hint }, ...state.messages.filter((m) => !m.mic)];
      render();
      const box = $('[data-input="transcript"]');
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length); // dictation appends rather than prepends
      return;
    }
    const rec = state.record;
    const base = rec.transcript ? `${rec.transcript} ` : '';
    state.messages = state.messages.filter((m) => !m.mic);
    state.recording = true;
    render();
    setMicStatus('Starting microphone... allow access if asked');
    adapter.start({
      lang: settings.get().lang,
      onStatus: setMicStatus,
      onText: (text) => {
        if (state.record !== rec) return;
        rec.transcript = base + text;
        const ta = $('[data-input="transcript"]');
        if (ta) ta.value = rec.transcript;
        saveSoon();
      },
      onError: (code) => {
        logger.warn('speech.error', { code });
        state.recording = false;
        state.messages = [{ kind: 'warn', mic: true, en: speechErrorMessage(code) }, ...state.messages.filter((m) => !m.mic)];
        render();
      },
      onEnd: () => {
        if (!state.recording) return;
        state.recording = false;
        saveSoon();
        render();
      },
    });
  }

  function stopRecording() {
    if (!state.recording) return;
    state.recording = false;
    for (const a of speech.adapters) a.stop();
    saveSoon();
    render();
  }

  function fieldMic(key) {
    const chosen = activeAdapter();
    if (chosen.id === 'wispr' || chosen.id === 'manual') {
      // Never open the browser microphone here: Wispr Flow types into the focused input itself.
      const input = $('[data-input="field"][data-key="' + key + '"]');
      if (input) {
        if (chosen.id === 'wispr') state.dictatingKey = key;
        // Within this click, so the browser may download its translation model if it hasn't yet.
        void browserTranslator.prepare(settings.get().lang === 'mr-IN' ? 'mr' : 'hi');
        input.focus();
        input.select(); // a re-spoken answer replaces the old one
        toast(chosen.id === 'wispr' ? WISPR_FIELD_HINT : 'Manual input selected in Settings. Type the answer.', 5000);
      } else {
        toast('Tap the right option below.', 4000);
      }
      return;
    }
    const adapter = speech.webSpeech;
    if (state.fieldRecording === key) {
      adapter.stop();
      return;
    }
    const hint = speechHint();
    if (hint) {
      toast(hint, 5000);
      $('[data-input="field"][data-key="' + key + '"]')?.focus();
      return;
    }
    stopRecording();
    stopSpeaking();
    state.fieldRecording = key;
    render();
    let last = '';
    adapter.start({
      lang: settings.get().lang,
      continuous: false,
      onText: (t) => {
        last = t;
      },
      onError: (code) => {
        state.fieldRecording = null;
        toast(speechErrorMessage(code), 5000);
        render();
      },
      onEnd: (text) => {
        state.fieldRecording = null;
        const said = text || last;
        if (said && template().fields.find((f) => f.key === key)?.type === 'date') {
          state.dictatingKey = key;
          onFieldTyped(key, said);
          void runConversion(key);
          render();
          return;
        }
        const result = said ? extractAll(said, template(), { onlyKeys: [key], single: true })[key] : null;
        if (result) {
          setFieldValue(key, result.value, { confidence: result.confidence, source: 're-spoken' });
          toast(`Updated: ${result.value}`);
        } else {
          toast("Didn't catch that. Tap the mic and say it again, or type.");
        }
        render();
      },
    });
  }

  // ---------- read question aloud ----------
  let resumeAfterSpeech = null;

  function finishSpeaking() {
    state.speakingKey = null;
    const resume = resumeAfterSpeech;
    resumeAfterSpeech = null;
    render();
    resume?.();
  }

  function stopSpeaking() {
    if (!state.speakingKey) return;
    tts.cancel();
    state.speakingKey = null;
    resumeAfterSpeech = null;
  }

  /** Reads a question aloud. Recording pauses meanwhile so the app's voice is not transcribed as an answer. */
  function speakQuestion(key) {
    if (state.speakingKey === key) {
      tts.cancel();
      finishSpeaking();
      return;
    }
    const field = template().fields.find((f) => f.key === key);
    if (!field) return;
    if (!tts.available()) {
      toast('This browser cannot read aloud. Try Chrome on Android.');
      return;
    }
    let prompt = promptFor(field, settings.get().lang);
    if (prompt.lang === 'hi-IN' && tts.hasVoice('hi-IN') === false) {
      prompt = promptFor(field, 'en-IN');
      toast('No Hindi voice on this device, reading in English. Add Hindi under phone Settings -> Text-to-speech.', 5000);
    }
    tts.cancel();
    const rec = state.record;
    if (state.recording) {
      stopRecording();
      resumeAfterSpeech = () => {
        if (state.record === rec && state.screen === 'capture' && !state.recording) startRecording();
      };
    } else {
      resumeAfterSpeech = null;
    }
    state.speakingKey = key;
    render();
    logger.info('tts.question_read', { field: key, lang: prompt.lang });
    tts.speak(prompt.text, prompt.lang, {
      onEnd: finishSpeaking,
      onError: (code) => {
        logger.warn('tts.error', { code });
        toast('Could not read the question aloud.');
        finishSpeaking();
      },
    });
  }

  // ---------- extraction + verification ----------
  async function runExtraction() {
    stopRecording();
    const rec = state.record;
    const t = template();
    if (!rec.transcript.trim()) {
      toast('Record or type the conversation first.');
      return;
    }
    settings.cachePhrase(rec.transcript);
    state.verifying = true;
    state.messages = [{ kind: 'info', en: 'Checking extraction setup...', hi: 'एक्सट्रैक्शन सेटअप जाँचा जा रहा है...' }];
    render();
    const sarvamMissing = await warnIfSarvamKeyMissing();
    state.verifying = false;
    if (state.record !== rec) return;

    // Sarvam (via the backend) is the primary extractor when online; on-device regex is the fallback.
    let found = null;
    let source = 'voice';
    let remoteIssues = [];
    const endpoint = extractEndpoint();
    if (!sarvamMissing && endpoint && isOnline() && fetchImpl) {
      state.verifying = true;
      state.messages = []; // the disabled button already shows that work is in progress
      render();
      try {
        const remote = await extractRemote({ endpoint, transcript: rec.transcript, template: t, fetchImpl });
        found = remote.found;
        remoteIssues = remote.issues;
        source = 'llm';
      } catch (err) {
        logger.warn('extract.remote_failed', { recordId: rec.record_id, error: err });
      } finally {
        state.verifying = false;
      }
      if (state.record !== rec) return;
    }
    if (!found) found = extractAll(rec.transcript, t);

    const before = { ...rec.values };
    const notes = {};
    const corrections = [];
    for (const [key, r] of Object.entries(found)) {
      const existingSource = rec.meta[key]?.source;
      if (existingSource === 'typed' || existingSource === 're-spoken' || rec.meta[key]?.manual) continue; // never overwrite a manual fix
      rec.values[key] = r.value;
      rec.meta[key] = { confidence: r.confidence, source, corrected: Boolean(r.corrected) };
      if (r.corrected) {
        corrections.push({ field: t.fields.find((f) => f.key === key), value: r.value });
        notes[key] = 'self-correction heard';
      }
    }
    audit(rec, [
      auditEntry({ type: AUDIT_TYPES.extracted, at: now(), actor: actor(), note:
        `${activeFields(t, rec.values).filter((f) => found[f.key]).length} of ${activeFields(t, rec.values).length} answers found` }),
      ...diffValues(before, rec.values, { at: now(), actor: actor(), source, notes }),
    ]);
    await saveNow();
    state.verifying = true;
    state.messages = [{ kind: 'info', en: 'Saved locally - verifying answers...', hi: 'फ़ोन में सेव हो गया - जाँच हो रही है।' }];
    render();

    // If Sarvam already read this transcript, gap-filling stays on-device rather than calling it again.
    const verifyEndpoint = source === 'llm' ? '' : settings.get().llmEndpoint;
    const verify = (r) => verifyWithAgent({ record: r, template: t, endpoint: verifyEndpoint, online: isOnline(), fetchImpl, logger });
    let agentIssues = [...remoteIssues];
    try {
      const result = await runVerificationLoop({ record: rec, template: t, verify });
      const filled = diffValues(rec.values, result.values, { at: now(), actor: actor() })
        .map((e) => ({ ...e, source: result.meta[e.field]?.source || 'local' }));
      audit(rec, filled);
      rec.values = result.values;
      rec.meta = result.meta;
      agentIssues.push(...result.issues);
      await saveNow();
    } catch (err) {
      handleError(err, 'verify.failed', { recordId: rec.record_id });
    } finally {
      state.verifying = false;
    }
    if (state.record !== rec) return;
    const check = checkRecord(rec, t);
    state.messages = buildFeedback({ check: { ...check, issues: [...check.issues, ...agentIssues] }, corrections });
    render();
  }

  // ---------- submit + sync ----------
  async function completeSurvey() {
    if (state.submitting) return;
    const rec = state.record;
    state.submitting = true;
    render();
    try {
      const untranslated = await finishConversions(rec);
      if (state.record !== rec) return;
      // Checked after conversions finish, since one that fails can leave a required answer empty.
      const unanswered = missingRequired(template(), pruneIrrelevant(template(), rec.values).values);
      if (unanswered.length) {
        toast(`Answer all required questions to submit. Missing: ${unanswered.map((f) => f.label).join(', ')}`, 6000);
        return;
      }
      if (untranslated.length) toast(`Submitting with answers not in English: ${untranslated.join(', ')}`, 5000);
      const badDates = activeFields(template(), rec.values)
        .filter((f) => f.type === 'date' && !rec.values[f.key] && dateDraft(rec, f.key)?.trim());
      if (badDates.length) toast(`Submitting without a date for: ${badDates.map((f) => f.label).join(', ')}`, 5000);
      const warnings = [
        ...(untranslated.length ? [`submitted without English: ${untranslated.join(', ')}`] : []),
        ...badDates.map((f) => `unreadable date left empty: ${f.label} ("${dateDraft(rec, f.key)}")`),
      ];
      win.clearTimeout(saveTimer);
      const { values: kept, removed } = pruneIrrelevant(template(), rec.values);
      if (removed.length) {
        audit(rec, removed.map((field) => auditEntry({ type: AUDIT_TYPES.fieldChanged, at: now(), actor: actor(),
          field, from: rec.values[field], to: '', source: 'rule', note: 'cleared: question no longer applies' })));
        rec.values = kept;
        for (const k of removed) delete rec.meta[k];
      }
      audit(rec, [auditEntry({ type: AUDIT_TYPES.completed, at: now(), actor: actor(),
        note: warnings.join('; ') || undefined })]);
      state.record = await repo.enqueue(rec);
      for (const f of template().fields) dateDrafts.delete(draftKey(rec, f.key));
      if (settings.get().lastDraftId === rec.record_id) settings.update({ lastDraftId: null });
      state.completed = { id: rec.record_id, status: SYNC_STATUS.queued };
      logger.info('survey.completed', { recordId: rec.record_id });
      if (isOnline()) {
        try {
          const r = await syncService.syncOne(rec.record_id);
          state.completed = { id: rec.record_id, status: SYNC_STATUS.synced, note: r.note };
        } catch (err) {
          logger.warn('sync.immediate_failed', { recordId: rec.record_id, error: err });
          toast('Saved in the offline queue. Sync will retry automatically.');
        }
      }
    } catch (err) {
      handleError(err, 'survey.complete_failed', { recordId: rec.record_id });
    } finally {
      state.submitting = false;
      render();
    }
  }

  async function syncAll({ quiet = false } = {}) {
    if (state.syncing) return;
    state.syncing = true;
    render();
    try {
      const res = await syncService.syncAll();
      if (res.offline) {
        if (!quiet) toast('No network. Surveys are safe in the offline queue.');
        return;
      }
      if (!res.synced.length && !res.failed.length) {
        if (!quiet) toast('Nothing to sync.');
        return;
      }
      const notes = res.synced.filter((s) => s.note).map((s) => `${s.id}: ${s.note}`);
      if (res.failed.length) toast(`${res.synced.length} synced, ${res.failed.length} will retry later.`, 4500);
      else toast(notes.length ? `Synced. ${notes.join('; ')}` : `All ${res.synced.length} synced · Local copies cleared.`, 4500);
    } catch (err) {
      handleError(err, 'sync.all_failed');
    } finally {
      state.syncing = false;
      await refreshDashboard();
      render();
    }
  }

  // ---------- event wiring ----------
  const ACTIONS = {
    'nav-home': () => (state.record && !isCompleted() ? openLeaveDialog() : goHome()),
    'nav-start': () => startNewSurvey(),
    back: () => {
      if (state.screen === 'supervisor-record') return openSupervisor();
      if (state.screen === 'verify') return go('capture');
      else if (state.screen === 'submit' && !isCompleted()) return go('verify');
      else if (isCompleted()) return goHome();
      else openLeaveDialog();
      return undefined;
    },
    'toggle-network': () => {
      settings.update({ forceOffline: !settings.get().forceOffline });
      toast(isOnline() ? 'Online (simulated)' : 'Offline mode (simulated)');
      render();
      return isOnline() ? syncAll({ quiet: true }) : undefined;
    },
    'select-template': (el) => {
      const t = getTemplate(el.dataset.id);
      settings.update({ templateId: t.id, prefix: t.prefix });
      render();
    },
    start: () => startNewSurvey(),
    resume: (el) => resumeDraft(el.dataset.id),
    sync: () => syncAll(),
    consent: () => {
      state.record.consent = true;
      state.record.consent_at = now();
      audit(state.record, [auditEntry({ type: AUDIT_TYPES.consent, at: now(), actor: actor(), notes: 'voice recording granted' })]);
      render();
      return saveNow();
    },
    'no-consent': () => {
      state.record.consent = 'none';
      audit(state.record, [auditEntry({ type: AUDIT_TYPES.consent, at: now(), actor: actor(), notes: 'voice declined, typed only' })]);
      render();
      return saveNow();
    },
    mic: () => (state.recording ? stopRecording() : startRecording()),
    sample: (el) => {
      const s = samples()[Number(el.dataset.index)];
      if (!s) return undefined;
      state.record.transcript = s.text;
      render();
      return saveNow();
    },
    extract: () => runExtraction(),
    'to-verify': () => {
      stopRecording();
      void warnIfSarvamKeyMissing();
      go('verify');
    },
    opt: (el) => {
      setFieldValue(el.dataset.key, el.dataset.value);
      render();
    },
    'field-mic': (el) => fieldMic(el.dataset.key),
    'speak-field': (el) => speakQuestion(el.dataset.key),
    'to-submit': () => {
      state.completed = null;
      go('submit');
    },
    'to-capture': () => go('capture'),
    complete: () => completeSurvey(),
    home: () => goHome(),
    next: () => startNewSurvey(),
    'dialog-stay': () => {
      state.modal = null;
      render();
    },
    'dialog-leave': async () => {
      const target = state.leaveTarget;
      await goHome();
      if (target === 'supervisor') return openSupervisor();
      if (target === 'supervisor-forms') return openSupervisorForms();
      if (target === 'supervisor-flagged') return openSupervisorFlagged();
      if (target === 'enumerator-flagged') return openEnumeratorFlagged();
      if (target === 'drafts') return openDrafts();
      return undefined;
    },
    'nav-supervisor': () => (state.record && !isCompleted() ? openLeaveDialog('supervisor') : goHome().then(openSupervisor)),
    'nav-forms': () => (state.record && !isCompleted() ? openLeaveDialog('supervisor-forms') : goHome().then(openSupervisorForms)),
    'nav-flagged': () => {
      const target = state.user?.role === ROLES.supervisor ? 'supervisor-flagged' : 'enumerator-flagged';
      const open = state.user?.role === ROLES.supervisor ? openSupervisorFlagged : openEnumeratorFlagged;
      return state.record && !isCompleted() ? openLeaveDialog(target) : goHome().then(open);
    },
    'nav-drafts': () => (state.record && !isCompleted() ? openLeaveDialog('drafts') : goHome().then(openDrafts)),
    'sup-refresh': () => loadSupervisorReport(),
    'sup-record': (el) => openSupervisorRecord(el.dataset.id),
    'enum-update-flagged': (el) => updateFlaggedRecord(el.dataset.id),
    'play-sample': () => playSample(),
    'sign-out': () => signOut(),
    'to-login': () => {
      state.screen = 'login';
      state.auth = { ...state.auth, demoAccounts: null, error: '' };
      render();
    },
    'setup-demo': async () => {
      try {
        state.auth = { ...state.auth, demoAccounts: await auth.seedDemo(), error: '' };
      } catch (err) {
        state.auth = { ...state.auth, error: toUserMessage(err) };
      }
      render();
    },
    'sup-tab': (el) => {
      state.screen = el.dataset.tab;
      state.admin = { ...state.admin, teamError: '' };
      if (state.screen === 'supervisor') return openSupervisor();
      render();
      return undefined;
    },
    'form-example': () => downloadExampleForm(),
    'form-archive': (el) => {
      templateStore.archive(el.dataset.id);
      if (settings.get().templateId === el.dataset.id) settings.update({ templateId: listTemplates()[0].id, prefix: listTemplates()[0].prefix });
      if (state.admin.importResult?.template?.id === el.dataset.id) state.admin.importResult = null;
      toast('Form removed from the survey picker. Surveys already collected with it are kept.');
      render();
    },
    'team-remove': (el) => {
      try {
        auth.removeUser(el.dataset.id);
        toast(`${el.dataset.id} removed.`);
      } catch (err) {
        state.admin.teamError = toUserMessage(err);
      }
      render();
    },
    'load-demo': async () => {
      const n = await supervisorSource.loadDemo({ now: now() });
      toast(`Loaded ${n} demo households.`);
      await loadSupervisorReport();
    },
  };

  // ---------- supervisor ----------
  async function loadSupervisorReport() {
    const sup = state.supervisor;
    sup.loading = true;
    sup.error = '';
    render();
    try {
      let records = await supervisorSource.list();
      if (!records.length) {
        await supervisorSource.loadDemo({ now: now() });
        records = await supervisorSource.list();
        logger.info('supervisor.demo_autoloaded', { count: records.length });
      }
      sup.hasDemo = records.some((r) => r.demo);
      sup.report = buildSupervisorReport(records, { now: now(), days: sup.days, templateId: sup.templateId, enumeratorId: sup.enumeratorId });
      if (sup.enumeratorId !== 'all' && !sup.report.filters.enumerators.includes(sup.enumeratorId)) {
        sup.enumeratorId = 'all';
        sup.report = buildSupervisorReport(records, { now: now(), days: sup.days, templateId: sup.templateId, enumeratorId: 'all' });
      }
    } catch (err) {
      sup.error = toUserMessage(err);
      handleError(err, 'supervisor.load_failed');
    } finally {
      sup.loading = false;
      render();
    }
  }

  async function openSupervisor() {
    state.screen = 'supervisor';
    state.supervisor.detail = null;
    await loadSupervisorReport();
    win.scrollTo(0, 0);
  }

  async function openSupervisorForms() {
    state.screen = 'supervisor-forms';
    state.supervisor.detail = null;
    render();
    win.scrollTo(0, 0);
  }

  async function openSupervisorFlagged() {
    state.screen = 'supervisor-flagged';
    state.supervisor.detail = null;
    await loadSupervisorReport();
    win.scrollTo(0, 0);
  }

  async function loadEnumeratorFlagged() {
    const flagged = state.enumeratorFlagged;
    flagged.loading = true;
    flagged.error = '';
    render();
    try {
      const records = await supervisorSource.list();
      const items = [];
      for (const record of records) {
        if (!record.server_received_at || (!record.demo && !ownsRecord(record))) continue;
        const flags = flagRecord(record);
        if (!flags.length) continue;
        const local = await repo.get(record.record_id);
        items.push({
          id: record.record_id,
          demo: Boolean(record.demo),
          template: getTemplate(record.survey_template_id).name,
          completedAt: record.completed_at,
          flags,
          localStatus: local?.sync_status || '',
        });
      }
      flagged.items = items.sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
    } catch (err) {
      flagged.error = toUserMessage(err);
      handleError(err, 'enumerator.flagged_load_failed');
    } finally {
      flagged.loading = false;
      render();
    }
  }

  async function openEnumeratorFlagged() {
    state.screen = 'enumerator-flagged';
    await loadEnumeratorFlagged();
    win.scrollTo(0, 0);
  }

  async function updateFlaggedRecord(id) {
    if (state.user?.role !== ROLES.enumerator) {
      toast('Only an enumerator can update their flagged surveys.');
      return;
    }
    const source = await supervisorSource.get(id);
    if (!source || !source.server_received_at || (!source.demo && !ownsRecord(source))) {
      toast('That flagged survey is no longer available for your account.');
      await loadEnumeratorFlagged();
      return;
    }
    const flags = flagRecord(source);
    if (!flags.length) {
      toast('This survey no longer needs an update.');
      await loadEnumeratorFlagged();
      return;
    }
    const local = await repo.get(id);
    if (local?.sync_status === SYNC_STATUS.draft) {
      await resumeDraft(id);
      return;
    }
    if (local?.sync_status === SYNC_STATUS.queued) {
      toast('An update for this survey is already waiting to sync.');
      return;
    }
    if (local && local.sync_status !== SYNC_STATUS.synced) {
      toast('This survey has unfinished local work. Open it from Draft forms first.');
      return;
    }
    const startedAt = now();
    const record = {
      ...source,
      original_created_at: source.original_created_at || source.created_at,
      created_at: startedAt,
      date: new Date(startedAt).toISOString().slice(0, 10),
      correction_started_at: startedAt,
      sync_status: SYNC_STATUS.draft,
      updated_at: startedAt,
    };
    audit(record, [auditEntry({
      type: AUDIT_TYPES.correctionStarted,
      at: startedAt,
      actor: actor(),
      note: 'Enumerator reopened a flagged survey for correction',
    })]);
    try {
      state.record = await repo.saveDraft(record);
      settings.update({ lastDraftId: id });
      state.savedAt = new Date(startedAt);
      state.completed = null;
      state.messages = [{ kind: 'info', en: `Updating flagged survey ${id}. Your changes will keep the same record ID.` }];
      go('verify');
    } catch (err) {
      handleError(err, 'enumerator.flagged_update_start_failed', { recordId: id });
    }
  }

  async function openSupervisorRecord(id) {
    const record = await supervisorSource.get(id);
    if (!record) {
      toast('That household is no longer available.');
      return;
    }
    const template = getTemplate(record.survey_template_id);
    const metrics = recordMetrics(record, template);
    Object.assign(state.supervisor, { detail: record, detailMetrics: metrics, detailFlags: flagRecord(record, template, metrics) });
    state.screen = 'supervisor-record';
    render();
    win.scrollTo(0, 0);
  }

  // ---------- sample recording (demo) ----------
  let simulation = null;

  /** Streams a bundled sample conversation into the transcript as if it were being heard live, then extracts. */
  function playSample() {
    if (state.simulating) return finishSample(true);
    const list = samples().filter((s) => s.bundled);
    if (!list.length) return undefined;
    stopRecording();
    stopSpeaking();
    const t = template();
    const idx = ((state.sampleIndex[t.id] ?? -1) + 1) % list.length;
    state.sampleIndex[t.id] = idx;
    if (typeof list[idx].text !== 'string' || !list[idx].text.trim()) {
      throw new ValidationError('The selected sample conversation has no transcript.');
    }
    const rec = state.record;
    for (const [k, m] of Object.entries(rec.meta)) {
      if (['voice', 'llm', 'local'].includes(m?.source)) {
        delete rec.values[k];
        delete rec.meta[k];
      }
    }
    const text = list[idx].text;
    const words = text.split(/\s+/);
    const sim = { rec, text, timer: null, done: null };
    simulation = sim;
    state.simulating = true;
    rec.transcript = '';
    render();
    setMicStatus(`Playing sample: ${list[idx].label}`);
    let shown = 0;
    const step = () => {
      if (!state.simulating || state.record !== rec) return;
      shown = Math.min(shown + 3, words.length);
      rec.transcript = words.slice(0, shown).join(' ');
      const ta = $('[data-input="transcript"]');
      if (ta) ta.value = rec.transcript;
      if (shown < words.length) sim.timer = win.setTimeout(step, 90);
      else finishSample(false);
    };
    step();
    return sim.done || undefined;
  }

  function finishSample(skipToEnd) {
    if (!simulation) return undefined;
    const sim = simulation;
    win.clearTimeout(sim.timer);
    if (skipToEnd) sim.rec.transcript = sim.text;
    state.simulating = false;
    simulation = null;
    sim.done = Promise.resolve()
      .then(() => (state.record === sim.rec ? runExtraction() : undefined))
      .catch((err) => {
        logger.error('sample.playback_failed', { recordId: sim.rec.record_id, error: err });
        if (state.record !== sim.rec) return;
        state.messages = [{ kind: 'warn', mic: true, en: 'The sample conversation could not be processed. Try again or type the conversation below.' },
          ...state.messages.filter((message) => !message.mic)];
        render();
      });
    return sim.done;
  }

  // ---------- sign-in, team, forms ----------
  function landingScreen() {
    if (!auth.hasUsers()) return 'setup';
    return state.user ? 'home' : 'login';
  }

  async function enterApp(user) {
    state.user = user;
    state.auth = { error: '', busy: false, demoAccounts: null, lastId: '' };
    state.screen = 'home';
    await ensureDashboardDemoData();
    await refreshDashboard();
    render();
  }

  async function signOut(reason = '') {
    stopSpeaking();
    stopRecording();
    if (simulation) finishSample(false);
    await saveNow();
    auth.signOut();
    logger.info('auth.signed_out', { reason: reason ? 'expired' : 'user' });
    state.user = null;
    state.record = null;
    state.completed = null;
    state.modal = null;
    state.messages = [];
    state.auth = { ...state.auth, error: reason, busy: false };
    state.screen = 'login';
    render();
  }

  const FORMS = {
    async login(v) {
      state.auth = { ...state.auth, busy: true, error: '', lastId: v.id || '' };
      render();
      try {
        await enterApp(await auth.signIn(v.id, v.pin));
      } catch (err) {
        state.auth = { ...state.auth, busy: false, error: toUserMessage(err) };
        render();
      }
    },
    async setup(v) {
      if (v.pin !== v.pin2) {
        state.auth = { ...state.auth, error: 'The two PINs do not match.' };
        render();
        return;
      }
      state.auth = { ...state.auth, busy: true, error: '' };
      render();
      try {
        await auth.createUser({ id: v.id, name: v.name, role: ROLES.supervisor, pin: v.pin });
        await enterApp(await auth.signIn(v.id, v.pin));
      } catch (err) {
        state.auth = { ...state.auth, busy: false, error: toUserMessage(err) };
        render();
      }
    },
    async 'add-user'(v) {
      state.admin = { ...state.admin, busy: true, teamError: '' };
      render();
      try {
        const u = await auth.createUser({ id: v.id, name: v.name, role: v.role, pin: v.pin });
        toast(`${u.name} (${u.id}) can now sign in on this device.`);
      } catch (err) {
        state.admin.teamError = toUserMessage(err);
      } finally {
        state.admin.busy = false;
        render();
      }
    },
  };

  async function importForm(file) {
    if (!file) return;
    state.admin = { ...state.admin, importing: true, importResult: null };
    render();
    try {
      if (file.size > 2_000_000) throw new ValidationError('Form too large', { userMessage: 'Form files must be smaller than 2 MB.' });
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { template: t, warnings } = await importFormFile({ name: file.name, bytes }, { now: now() });
      templateStore.save(t);
      state.admin.importResult = { template: t, warnings };
      logger.info('forms.imported', { templateId: t.id, questions: t.fields.length, warnings: warnings.length });
    } catch (err) {
      logger.warn('forms.import_failed', { error: err });
      state.admin.importResult = { error: toUserMessage(err) };
    } finally {
      state.admin.importing = false;
      render();
    }
  }

  function downloadExampleForm() {
    const blob = new Blob([writeXlsx(EXAMPLE_FORM)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = url;
    a.download = 'vanisurvey-example-xlsform.xlsx';
    doc.body.appendChild(a);
    a.click();
    a.remove();
    win.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- access control ----------
  const PUBLIC_ACTIONS = new Set(['setup-demo', 'to-login', 'toggle-network']);
  const SUPERVISOR_ACTIONS = new Set(['nav-supervisor', 'nav-forms', 'sup-refresh', 'sup-record', 'load-demo', 'sup-tab', 'form-example', 'form-archive', 'team-remove']);
  const ENUMERATOR_ACTIONS = new Set(['enum-update-flagged']);
  const PUBLIC_FORMS = new Set(['login', 'setup']);

  function authorize(name, { isForm = false } = {}) {
    if (isForm ? PUBLIC_FORMS.has(name) : PUBLIC_ACTIONS.has(name)) return true;
    if (state.user && !auth.currentUser()) {
      void signOut('Your session ended. Sign in again - your draft is saved on this device.');
      return false;
    }
    if (!state.user) {
      state.screen = landingScreen();
      render();
      return false;
    }
    if (!isForm && ENUMERATOR_ACTIONS.has(name) && state.user.role !== ROLES.enumerator) {
      logger.warn('auth.forbidden', { action: name, userId: state.user.id });
      toast('Only an enumerator can update their flagged surveys.');
      return false;
    }
    const supervisorOnly = isForm ? name === 'add-user' : SUPERVISOR_ACTIONS.has(name);
    if (supervisorOnly && state.user.role !== ROLES.supervisor) {
      logger.warn('auth.forbidden', { action: name, userId: state.user.id });
      toast('Only a supervisor can open this.');
      return false;
    }
    return true;
  }

  function handleSubmit(e) {
    const form = e.target.closest?.('form[data-form]');
    if (!form) return;
    e.preventDefault();
    const name = form.dataset.form;
    const values = Object.fromEntries(new win.FormData(form).entries());
    if (!FORMS[name] || !authorize(name, { isForm: true })) return;
    Promise.resolve().then(() => FORMS[name](values)).catch((err) => handleError(err, 'form.failed', { form: name }));
  }

  function handleClick(e) {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const action = guardedActions[el.dataset.action];
    if (!action) return;
    e.preventDefault();
    Promise.resolve()
      .then(() => action(el))
      .catch((err) => handleError(err, 'action.failed', { action: el.dataset.action }));
  }

  function handleInput(e) {
    const el = e.target;
    switch (el.dataset?.input) {
      case 'prefix': {
        const s = settings.update({ prefix: el.value });
        if (el.value !== s.prefix) el.value = s.prefix;
        const next = $('[data-ref="next-id"]');
        if (next) next.textContent = settings.peekRecordId();
        break;
      }
      case 'enumerator': {
        const s = settings.update({ enumeratorId: el.value });
        if (el.value !== s.enumeratorId) el.value = s.enumeratorId;
        break;
      }
      case 'transcript':
        state.record.transcript = el.value;
        saveSoon();
        break;
      case 'field':
        onFieldTyped(el.dataset.key, el.value);
        el.closest('.field')?.classList.toggle('empty', isEmpty(state.record.values[el.dataset.key]));
        refreshMissing();
        break;
      default:
    }
  }

  const guardedActions = Object.fromEntries(Object.entries(ACTIONS).map(([name, fn]) => [name, (el) => (authorize(name) ? fn(el) : undefined)]));

  function handleChange(e) {
    const el = e.target;
    if (el.dataset?.input === 'form-file') {
      const file = el.files?.[0];
      el.value = '';
      if (authorize('form-archive')) void importForm(file);
      return;
    }
    try {
      if (el.dataset?.input === 'adapter') settings.update({ adapter: el.value });
      else if (el.dataset?.input === 'llm') {
        settings.update({ llmEndpoint: el.value });
        toast(el.value.trim() ? 'Extraction endpoint saved.' : "Using this server's extractor.");
      } else if (el.dataset?.input === 'field') {
        void runConversion(el.dataset.key); // leaving the field converts straight away
        settleDate(el.dataset.key);
        render();
      }
      else if (el.dataset?.input === 'sup-days') {
        state.supervisor.days = Number(el.value) || 7;
        void loadSupervisorReport();
      } else if (el.dataset?.input === 'sup-template') {
        state.supervisor.templateId = el.value;
        void loadSupervisorReport();
      } else if (el.dataset?.input === 'sup-enumerator') {
        state.supervisor.enumeratorId = el.value;
        void loadSupervisorReport();
      }
    } catch (err) {
      if (err instanceof ValidationError) toast(err.userMessage, 5000);
      else handleError(err, 'settings.update_failed');
    }
  }

  // Chart tooltip: one floating element; text set via textContent so data can never inject markup.
  let tip = null;
  function showTip(e) {
    const target = e.target.closest?.('[data-tip]');
    if (!target) return;
    if (!tip) {
      tip = doc.createElement('div');
      tip.className = 'viz-tip';
      tip.setAttribute('role', 'tooltip');
      doc.body.appendChild(tip);
    }
    tip.textContent = target.dataset.tip;
    const box = target.getBoundingClientRect();
    tip.style.left = `${Math.round(box.left + box.width / 2 + win.scrollX)}px`;
    tip.style.top = `${Math.round(box.top + win.scrollY - 8)}px`;
    tip.hidden = false;
  }

  function hideTip(e) {
    if (tip && e.target.closest?.('[data-tip]')) tip.hidden = true;
  }

  function handlePopState() {
    if (state.screen !== 'home' && state.record) {
      win.history.pushState({ vs: 1 }, '');
      openLeaveDialog();
    }
  }

  function handlePageHide() {
    if (state.record) void saveNow();
  }

  return {
    state,
    actions: guardedActions,
    forms: Object.fromEntries(Object.keys(FORMS).map((name) => [name, (values) => (authorize(name, { isForm: true }) ? FORMS[name](values) : undefined)])),
    importForm: (file) => (authorize('form-archive') ? importForm(file) : undefined),
    async start() {
      root.addEventListener('click', handleClick);
      overlay.addEventListener('click', handleClick);
      root.addEventListener('input', handleInput);
      root.addEventListener('change', handleChange);
      root.addEventListener('submit', handleSubmit);
      root.addEventListener('pointerover', showTip);
      root.addEventListener('pointerout', hideTip);
      root.addEventListener('focusin', showTip);
      root.addEventListener('focusout', hideTip);
      win.addEventListener('popstate', handlePopState);
      win.addEventListener('pagehide', handlePageHide);
      doc.addEventListener('visibilitychange', () => doc.hidden && handlePageHide());
      win.addEventListener('online', () => {
        render();
        if (isOnline()) void syncAll({ quiet: true });
      });
      win.addEventListener('offline', render);
      state.user = auth.currentUser();
      state.screen = landingScreen();
      if (state.user) {
        await ensureDashboardDemoData();
        await refreshDashboard();
      }
      render();
    },
  };
}