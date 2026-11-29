
const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40 });

// Respondent data (names, answers, transcripts) is PII and must never reach logs.
const SENSITIVE_KEYS = new Set(['transcript', 'values', 'value', 'name', 'title', 'text', 'answer', 'raw', 'from', 'to', 'audit']);

function redact(context) {
  const out = {};
  for (const [key, val] of Object.entries(context || {})) {
    if (SENSITIVE_KEYS.has(key)) out[key] = '[redacted]';
    else if (val instanceof Error) out[key] = { name: val.name, message: val.message };
    else if (val && typeof val === 'object' && !Array.isArray(val)) out[key] = redact(val);
    else out[key] = val;
  }
  return out;
}

/**
 * Creates a structured JSON logger.
 * @param {{ sink?: { log: Function, warn: Function, error: Function }, level?: keyof LEVELS, now?: () => string }} [opts]
 */
export function createLogger({ sink = console, level = 'info', now = () => new Date().toISOString() } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const emit = (lvl, event, context) => {
    if (LEVELS[lvl] < threshold) return;
    const line = JSON.stringify({ ts: now(), level: lvl, event, ...redact(context) });
    const fn = lvl === 'error' ? sink.error : lvl === 'warn' ? sink.warn : sink.log;
    fn.call(sink, line);
  };
  return {
    debug: (event, ctx) => emit('debug', event, ctx),
    info: (event, ctx) => emit('info', event, ctx),
    warn: (event, ctx) => emit('warn', event, ctx),
    error: (event, ctx) => emit('error', event, ctx),
  };
}

export const silentLogger = createLogger({ sink: { log() {}, warn() {}, error() {} } });
