
export const SPEECH_ERRORS = Object.freeze({
  'not-allowed': 'Microphone permission was blocked. Allow mic access for this site (lock icon in the address bar) and try again.',
  'service-not-allowed': 'Speech service is blocked in this browser. Use Chrome or Edge, or type below.',
  'network': "Speech service couldn't be reached. Browser speech uses Google's servers, which this network may block. Type below or use a cached phrase.",
  'audio-capture': 'No microphone found, or another app is using it.',
  'language-not-supported': 'This language is not supported by device speech. Switch to /* [unclear] */ Hinglish.',
  'init-failed': 'Speech recognition could not start in this browser.',
});

const FATAL_BEFORE_START = Object.freeze(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);
const RESTART_BASE_MS = 200;
const RESTART_MAX_MS = 3000;

export const speechErrorMessage = (code) => SPEECH_ERRORS[code] || `Speech error: ${code}. Type below instead.`;

/** Explains why live speech can't be used right now, or '' when it can. */
export function speechUnavailableReason({ SpeechRecognition, secureContext, online }) {
  if (!SpeechRecognition) return 'This browser has no built-in speech recognition (Firefox / some Safari builds). Use Chrome or Edge, or type below.';
  if (!secureContext) return 'Voice needs a secure page. Open via http://localhost or https://.';
  if (!online) return 'Offline: device speech needs network. Type below or tap a cached phrase.';
  return '';
}

/**
 * Browser Web Speech adapter. In continuous mode recording is controlled only by start()/stop();
 * after the first successful start, every pause, timeout or error restarts recognition with backoff.
 * @param {{ SpeechRecognition?: Function, isOnline: () => boolean, schedule?: (fn: Function, ms: number) => void }} deps
 */
export function createWebSpeechAdapter({ SpeechRecognition, isOnline, schedule = (fn, ms) => setTimeout(fn, ms) }) {
  let active = false;
  let current = null;

  return {
    id: 'webspeech',
    label: 'Device speech (need network)',
    available: () => Boolean(SpeechRecognition) && isOnline(),
    isActive: () => active,
    /**
     * @param {{ lang: string, continuous?: boolean, onText: (text: string) => void, onEnd?: (text: string) => void,
     *   onStatus?: (s: string) => void, onError?: (code: string) => void }} handlers
     */
    start({ lang, continuous = true, onText, onEnd, onStatus = () => {}, onError = () => {} }) {
      active = true;
      let finalText = '';
      let interim = '';
      let started = false;
      let failures = 0;

      const restart = () => {
        const wait = Math.min(RESTART_BASE_MS * 2 ** Math.min(failures, 4), RESTART_MAX_MS);
        failures++;
        schedule(boot, wait);
      };
      const fail = (code) => {
        active = false;
        onError(code);
      };

      function boot() {
        if (!active) return;
        let r;
        try {
          r = new SpeechRecognition();
        } catch {
          if (started) restart();
          else fail('init-failed');
          return;
        }
        r.lang = lang === 'bho-IN' ? 'hi-IN' : lang;
        r.continuous = continuous;
        r.interimResults = true;
        r.maxAlternatives = 1;
        r.onstart = () => {
          started = true;
          onStatus(continuous ? 'Listening... pauses are fine, tap the button to stop' : 'Listening...');
        };
        r.onspeechstart = () => onStatus('Hearing speech...');
        r.onresult = (e) => {
          interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const t = e.results[i][0].transcript;
            if (e.results[i].isFinal) finalText += `${t} `;
            else interim += t;
          }
          failures = 0;
          onText(finalText + interim);
        };
        r.onerror = (e) => {
          if (!started && (FATAL_BEFORE_START.includes(e.error) || !continuous)) fail(e.error);
          else if (e.error === 'network') onStatus('Weak network - still recording, retrying...');
        };
        r.onend = () => {
          if (interim) {
            finalText += `${interim} `;
            interim = '';
            onText(finalText);
          }
          if (active && continuous) {
            onStatus('Paused · still recording, keep talking');
            restart();
            return;
          }
          active = false;
          onEnd?.(finalText.trim());
        };
        try {
          r.start();
          current = r;
        } catch {
          if (started) restart();
          else fail('init-failed');
        }
      }
      boot();
    },
    stop() {
      active = false;
      try {
        current?.stop();
      } catch {
        // already stopped
      }
    },
  };
}

export const WISPR_HINT = 'Wispr Flow: hold your Wispr hotkey and speak - the text appears in the box below. Press Extract when done.';
export const WISPR_FIELD_HINT = 'Wispr Flow: hold your Wispr hotkey and say the answer - it is typed into this field.';

/**
 * Wispr Flow has no browser SDK: the desktop app (or iOS keyboard) types into whichever text field has
 * focus, and that field's input handler picks the text up. So this adapter never opens the browser
 * microphone; the app focuses the text box and shows WISPR_HINT. It is the default ('auto') voice input;
 * browser speech is used only when chosen explicitly in Settings.
 */
export function createWisprAdapter() {
  return {
    id: 'wispr', label: 'Wispr Flow (desktop app / iOS keyboard)',
    available: () => true, isActive: () => false, start() {}, stop() {},
  };
}

export function createManualAdapter() {
  return { id: 'manual', label: 'Manual typing + cached phrases (offline)', available: () => true, isActive: () => false, start() {}, stop() {} };
}

/** Picks the preferred adapter when available, otherwise the first available in priority order. */
export function pickAdapter(adapters, preferred = 'auto') {
  const byId = Object.fromEntries(adapters.map((a) => [a.id, a]));
  if (preferred !== 'auto' && byId[preferred]?.available()) return byId[preferred];
  return adapters.find((a) => a.available()) || byId.manual;
}
