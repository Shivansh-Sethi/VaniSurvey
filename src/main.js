import { createLogger } from './lib/logger.js';
import { createMemoryStore, openIndexedDbStore, storageFailureMessage } from './data/db.js';
import { createSettingsStore } from './data/settings.js';
import { createRecordRepository } from './data/records.js';
import { createSimulatedTransport, createSyncService } from './data/sync.js';
import { createManualAdapter, createWebSpeechAdapter, createWisprAdapter } from './speech/adapters.js';
import { createApp } from './ui/app.js';
import { createSupervisorSource } from './data/supervisor.js';
import { createSpeaker } from './speech/tts.js';
import { createAuthStore } from './data/auth.js';
import { createTemplateStore } from './data/template-store.js';

const logger = createLogger({ label: 'info' });

function safeLocalStorage() {
  try {
    return window.localStorage;
  } catch {
    return undefined; // blocked by browser privacy settings; settings store falls back to memory
  }
}

function showBootNotice(text) {
  const root = document.getElementById('app');
  root.innerHTML = `<div class="fatal"><h2>Finishing an update...</h2><p></p></div>`;
  root.querySelector('p').textContent = text;
}

async function openStore() {
  let factory;
  try {
    factory = window.indexedDB;
  } catch {
    factory = undefined; // some privacy modes throw on access
  }
  try {
    const store = await openIndexedDbStore(factory, {
      onBlocked: () => {
        logger.warn('storage.upgrade_blocked');
        showBootNotice('VaniSurvey is open in another tab with an older version. Close that tab (or reload it) and this page will continue automatically. Nothing is lost.');
      },
      onVersionChange: () => {
        logger.info('storage.version_change');
        showBootNotice('VaniSurvey was updated in another tab. Reload this page to continue.');
      },
    });
    return { store, warning: '' };
  } catch (err) {
    logger.error('storage.indexeddb_unavailable', { error: err, reason: err.reason });
    return { store: createMemoryStore(), warning: storageFailureMessage(err.reason) };
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js').catch((err) => logger.warn('sw.register_failed', { error: err }));
}

async function bootstrap() {
  const { store, warning } = await openStore();
  const templateStore = createTemplateStore({ storage: safeLocalStorage(), logger });
  templateStore.load(); // before settings, so a saved imported form id is recognized
  const settings = createSettingsStore({ storage: safeLocalStorage(), logger });
  const auth = createAuthStore({ storage: safeLocalStorage(), logger });
  const isOnline = () => navigator.onLine && !settings.get().forceOffline;
  const repo = createRecordRepository(store);
  const syncService = createSyncService({ repo, transport: createSimulatedTransport({ store }), isOnline, logger });
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const webSpeech = createWebSpeechAdapter({ SpeechRecognition: SR, isOnline });

  const app = createApp({
    root: document.getElementById('app'),
    overlay: document.getElementById('overlay'),
    win: window,
    repo,
    settings,
    syncService,
    supervisorSource: createSupervisorSource(store),
    auth,
    templateStore,
    speech: { SR, webSpeech, adapters: [createWisprAdapter(), webSpeech, createManualAdapter()] },
    tts: createSpeaker({ synth: window.speechSynthesis, Utterance: window.SpeechSynthesisUtterance }),
    isOnline,
    logger,
    fetchImpl: window.fetch.bind(window),
    // scripts/serve.mjs proxies /api/* to the Sarvam backend, so the default endpoint is same-origin.
    defaultEndpoint: `${window.location.origin}/api/extract`,
    storageWarning: warning,
  });
  await app.start();
  registerServiceWorker();
  logger.info('app.started', { storage: store.kind });
}

window.addEventListener('error', (e) => logger.error('window.error', { message: e.message, source: e.filename, line: e.lineno }));
window.addEventListener('unhandledrejection', (e) => logger.error('window.unhandled_rejection', { error: e.reason instanceof Error ? e.reason : String(e.reason) }));

bootstrap().catch((err) => {
  logger.error('app.bootstrap_failed', { error: err });
  const root = document.getElementById('app');
  root.innerHTML = `<div class="fatal"><h2>VaniSurvey could not start</h2><p>Reload the page. Surveys already saved on this device are safe.</p></div>`;
});