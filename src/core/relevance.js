
import { compileExpression } from './expressions.js';

const compiled = new WeakMap();

function compiledFor(field, prop) {
  let entry = compiled.get(field);
  if (!entry) {
    entry = {};
    compiled.set(field, entry);
  }
  if (!(prop in entry)) {
    try {
      entry[prop] = field[prop] ? compileExpression(field[prop]) : null;
    } catch {
      entry[prop] = null; // invalid rules are reported at import time; at runtime the question just stays visible
    }
  }
  return entry[prop];
}

/** Values are stored as option labels; imported XLSForm rules compare against choice names. */
function exprValue(field, value) {
  if (field?.choiceNames && value in field.choiceNames) return field.choiceNames[value];
  return value;
}

/**
 * The questions that should be asked given the answers so far, in form order. A question whose
 * `relevant` rule is false is skipped, and anything it refers to that is itself hidden counts as blank.
 * @returns {object[]} subset of template.fields
 */
export function activeFields(template, values = {}) {
  const byKey = Object.fromEntries(template.fields.map((f) => [f.key, f]));
  const visible = new Set();
  const out = [];
  for (const f of template.fields) {
    const rule = compiledFor(f, 'relevant');
    const show = !rule || rule.evaluate({ value: (name) => (visible.has(name) ? exprValue(byKey[name], values[name]) : '') });
    if (show) {
      visible.add(f.key);
      out.push(f);
    }
  }
  return out;
}

/** Required questions still unanswered. Questions hidden by an earlier answer are never required. */
export function missingRequired(template, values = {}) {
  return activeFields(template, values).filter((f) => f.required && (values[f.key] === undefined || values[f.key] === null || String(values[f.key]).trim() === ''));
}

/** Removes answers to questions that are no longer relevant (XLSForm semantics on submit). Pure. */
export function pruneIrrelevant(template, values = {}) {
  const active = new Set(activeFields(template, values).map((f) => f.key));
  const kept = {};
  const removed = [];
  for (const [k, v] of Object.entries(values)) {
    if (active.has(k) || !template.fields.some((f) => f.key === k)) kept[k] = v;
    else removed.push(k);
  }
  return { values: kept, removed };
}

/** Keys of questions that only appear because of another answer - shown with a "follow-up" tag. */
export const isFollowUp = (field) => Boolean(field.relevant);

/**
 * Checks an answer against the field's XLSForm `constraint` (e.g. ". > 0 and . <= 20").
 * @returns {boolean} true when there is no constraint, the value is blank, or it passes
 */
export function passesConstraint(template, field, value, values = {}) {
  const rule = compiledFor(field, 'constraint');
  if (!rule || value === undefined || value === null || value === '') return true;
  const byKey = Object.fromEntries(template.fields.map((f) => [f.key, f]));
  return rule.evaluate({ self: exprValue(field, value), value: (name) => exprValue(byKey[name], values[name]) });
}
