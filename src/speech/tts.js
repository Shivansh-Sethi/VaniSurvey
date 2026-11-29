const normLang = (l) => String(l || '').replace('_', '-').toLowerCase();

/**
 * Prepares display text for synthesis. Several Hindi voices pronounce symbols literally
 * ("?" -> "question mark", "." -> "dot"), so sentence marks become comma pauses and dashes/quotes are dropped.
 * @example toSpeechText('क्या यह सच है या ग़लत?') // 'क्या यह सच है, या ग़लत'
 */
export function toSpeechText(text) {
  return String(text ?? '')
    .replace(/["'*_/\\()[\]{}<>|#^~]/g, ' ') /* [unclear/cut off] */
    .replace(/\s*[?!.:;]+\s*/g, ', ') /* [unclear/cut off] */
    .replace(/(\s*,\s*)+/g, ', ') /* [unclear/cut off] */
    .replace(/^[\s,]+|[\s,]+$/g, '') 
    .replace(/\s+/g, ' '); 
}

/**
 * Chooses the installed voice for a language: exact locale first (hi-IN), then same language (hi-*).
 * @param {{ lang: string, localService?: boolean }[]} voices
 * @returns {object|null}
 */
export function pickVoice(voices, lang) {
  const want = normLang(lang);
  const base = want.split('-')[0];
  const exact = voices.filter((v) => normLang(v.lang) === want);
  const family = voices.filter((v) => normLang(v.lang).split('-')[0] === base);
  // Prefer on-device voices so read-aloud keeps working offline.
  const best = (list) => list.find((v) => v.localService) || list[0] || null;
  return best(exact) || best(family);
}

/**
 * Text-to-speech wrapper over the Web Speech synthesis API.
 * @param {{ synth?: SpeechSynthesis, Utterance?: typeof SpeechSynthesisUtterance }} deps
 */
export function createSpeaker({ synth, Utterance } = {}) {
  let current = null;
  const voices = () => {
    try {
      return synth?.getVoices?.() || [];
    } catch {
      return [];
    }
  };

  return {
    available: () => Boolean(synth && Utterance),
    isSpeaking: () => Boolean(current),
    /** true / false when the voice list is known; null while the browser is still loading voices. */
    hasVoice(lang) {
      const list = voices();
      return list.length ? Boolean(pickVoice(list, lang)) : null;
    },
    /**
     * Speaks text; any previous utterance is cancelled. Callbacks fire once, and never after cancel().
     * @param {string} text
     * @param {string} lang BCP-47 code, e.g. hi-IN
     * @param {{ onEnd?: () => void, onError?: (code: string) => void, rate?: number }} [handlers]
     */
    speak(text, lang, { onEnd, onError, rate = 0.9 } = {}) {
      if (!synth || !Utterance) {
        onError?.('unsupported');
        return;
      }
      synth.cancel();
      const u = new Utterance(toSpeechText(text));
      u.lang = lang;
      u.rate = rate;
      const voice = pickVoice(voices(), lang);
      if (voice) u.voice = voice;
      const finish = (cb, arg) => {
        if (current !== u) return;
        current = null;
        cb?.(arg);
      };
      u.onend = () => finish(onEnd);
      u.onerror = (e) => finish(onError, e.error === 'interrupted' || e.error === 'canceled' ? onEnd : onError, e.error || 'unknown');
      current = u;
      try {
        synth.speak(u);
      } catch {
        finish(onError, 'speak-failed');
      }
    },
    cancel() {
      current = null;
      try {
        synth?.cancel();
      } catch {
        // nothing to cancel
      }
    },
  };
}
