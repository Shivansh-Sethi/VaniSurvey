
import { ValidationError } from '../lib/errors.js';

/**
 * Safe evaluator for the XLSForm expression subset used by `relevant` and `constraint` columns:
 *   ${field} = 'value'   != > >= < <=   and / or   not(...)   selected(${field}, 'value')
 *   string-length(.)   true()   false()   '.' (the current answer, in constraints)   ( ... )
 * Expressions are parsed into closures; nothing is passed to eval/Function, so imported forms cannot run code.
 */

export class ExpressionError extends ValidationError {}

const TOKEN = /\s*(?:\$\{([A-Za-z_][\w.-]*)\}|('[^']*'|"[^"]*")|([+-]?(?:\d+\.\d*|\d*\.\d+|\d+))|(!=|>=|<=|=|>|<)|([(),])|(\.)|([A-Za-z_][\w-]*))/gy;

function tokenize(src) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    if (!src.slice(pos).trim()) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) throw new ExpressionError(`Unexpected "${src.slice(pos).trim().slice(0, 12)}" in expression: ${src}`);
    pos = TOKEN.lastIndex;
    if (m[1]) tokens.push({ t: 'ref', v: m[1].slice(2, -1) });
    else if (m[2]) tokens.push({ t: 'str', v: m[2].slice(1, -1).replace(/\\(.)/g, '$1') });
    else if (m[3]) tokens.push({ t: 'num', v: Number(m[3]) });
    else if (m[4]) tokens.push({ t: 'op', v: m[4] });
    else if (m[5]) tokens.push({ t: m[5] });
    else if (m[6]) tokens.push({ t: 'self' });
    else tokens.push({ t: 'word', v: m[7] });
  }
  return tokens;
}

const isBlank = (v) => v === undefined || v === null || v === '';
const asNumber = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : null);

function compare(op, a, b) {
  const na = asNumber(a);
  const nb = asNumber(b);
  if (op === '=' || op === '!=') {
    const eq = na !== null && nb !== null ? na === nb : String(a ?? '') === String(b ?? '');
    return op === '=' ? eq : !eq;
  }
  if (na === null || nb === null) return false;
  if (op === '>') return na > nb;
  if (op === '>=') return na >= nb;
  if (op === '<') return na < nb;
  return na <= nb;
}

const FUNCTIONS = {
  selected: (args) => String(args[0] ?? '').split(' ').includes(String(args[1] ?? '')),
  not: (args) => !args[0],
  'string-length': (args) => String(args[0] ?? '').length,
  true: () => true,
  false: () => false,
};
const ARITY = { selected: 2, not: 1, 'string-length': 1, true: 0, false: 0 };

function parse(tokens, src) {
  let i = 0;
  const peek = () => tokens[i];
  const take = (t, v) => {
    const tok = tokens[i];
    if (!tok || tok.t !== t || (v !== undefined && tok.v !== v)) {
      throw new ExpressionError(`Expected ${v || t} in expression: ${src}`);
    }
    i++;
    return tok;
  };
  const refs = new Set();

  function primary() {
    const tok = peek();
    if (!tok) throw new ExpressionError(`Unexpected end of expression: ${src}`);
    if (tok.t === '(') {
      i++;
      const e = orExpr();
      take(')');
      return e;
    }
    i++;
    if (tok.t === 'str' || tok.t === 'num') return () => tok.v;
    if (tok.t === 'self') return (ctx) => ctx.self;
    if (tok.t === 'ref') {
      refs.add(tok.v);
      return (ctx) => ctx.value(tok.v);
    }
    if (tok.t === 'word' && FUNCTIONS[tok.v]) {
      const name = tok.v;
      take('(');
      const args = [];
      if (peek()?.t !== ')') {
        args.push(orExpr());
        while (peek()?.t === ',') {
          i++;
          args.push(orExpr());
        }
      }
      take(')');
      if (args.length !== ARITY[name]) throw new ExpressionError(`${name}() takes ${ARITY[name]} argument(s): ${src}`);
      return (ctx) => FUNCTIONS[name](args.map((a) => a(ctx)));
    }
    throw new ExpressionError(`Unsupported "${tok.v ?? tok.t}" in expression: ${src}`);
  }

  function comparison() {
    const left = primary();
    const tok = peek();
    if (tok?.t === 'op') {
      i++;
      const right = primary();
      return (ctx) => compare(tok.v, left(ctx), right(ctx));
    }
    return left;
  }

  function andExpr() {
    let left = comparison();
    while (peek()?.t === 'word' && peek().v === 'and') {
      i++;
      const l = left;
      const r = comparison();
      left = (ctx) => Boolean(l(ctx)) && Boolean(r(ctx));
    }
    return left;
  }

  function orExpr() {
    let left = andExpr();
    while (peek()?.t === 'word' && peek().v === 'or') {
      i++;
      const l = left;
      const r = andExpr();
      left = (ctx) => Boolean(l(ctx)) || Boolean(r(ctx));
    }
    return left;
  }

  const root = orExpr();
  if (i !== tokens.length) throw new ExpressionError(`Unexpected "${tokens[i].v ?? tokens[i].t}" in expression: ${src}`);
  return { root, refs: [...refs] };
}

/**
 * Compiles an expression once; the result can be evaluated many times.
 * @param {string} source
 * @returns {{ source: string, refs: string[], evaluate: (ctx: { value: (name: string) => unknown, self?: unknown }) => boolean }}
 */
export function compileExpression(source) {
  const src = String(source ?? '').trim();
  if (!src) throw new ExpressionError('Empty expression');
  const { root, refs } = parse(tokenize(src), src);
  return { source: src, refs, evaluate: (ctx) => Boolean(root(ctx)) };
}

export { isBlank };
