
import { FIELD_TYPES, listCustomTemplates, registerTemplate } from '../config/templates.js';
import { ValidationError } from '../lib/errors.js';
import { resolveStorage } from './settings.js';

const KEY = 'vs_custom_templates';
const MAX_TEMPLATES = 20;

function isUsableTemplate(t) {
  return Boolean(t && typeof t.id === 'string' && t.id.startsWith('x_') && typeof t.name === 'string' && Array.isArray(t.fields) && t.fields.length > 0 && t.fields.every((f) => f && typeof f.key === 'string' && FIELD_TYPES.includes(f.type)));
}

/**
 * Persists imported (XLSForm) templates in localStorage and registers them with the template registry.
 * Re-importing a form with the same form_id replaces it (new version); "remove" archives it so
 * surveys already collected with it can still be opened.
 */
export function createTemplateStore({ storage, logger } = {}) {
  const store = resolveStorage(storage);
  const persist = () => {
    try {
      store.setItem(KEY, JSON.stringify(listCustomTemplates()));
    } catch (err) {
      logger?.warn('templates.persist_failed', { error: err });
      throw new ValidationError('template storage full', { userMessage: 'Not enough device storage to save this form.' });
    }
  };
  return {
    /** Loads saved forms into the registry; corrupt entries are skipped. @returns {number} count loaded */
    load() {
      let list = [];
      try {
        list = JSON.parse(store.getItem(KEY) || '[]');
      } catch (err) {
        logger?.warn('templates.corrupt', { error: err });
      }
      let n = 0;
      for (const t of Array.isArray(list) ? list : []) {
        if (!isUsableTemplate(t)) continue;
        registerTemplate(t);
        n++;
      }
      return n;
    },
    save(template) {
      const active = listCustomTemplates().filter((t) => !t.archived && t.id !== template.id);
      if (active.length >= MAX_TEMPLATES) throw new ValidationError('too many forms', { userMessage: `At most ${MAX_TEMPLATES} imported forms. Remove one first.` });
      registerTemplate({ ...template, archived: false });
      persist();
    },
    archive(id) {
      const t = listCustomTemplates().find((x) => x.id === id);
      if (!t) return false;
      registerTemplate({ ...t, archived: true });
      persist();
      return true;
    },
  };
}
