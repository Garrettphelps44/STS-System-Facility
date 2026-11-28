// Custom formula columns ("+ ƒ" on a Test Database column). A formula is
// written in ONE variable — the test it was opened from — e.g.
// "bsq * 0.9" or "22.5 / fly10". Input is checked against a whitelist and
// then parsed by the small recursive-descent parser below; nothing the
// coach types is ever handed to eval/new Function.

export const FORMULA_FUNCS = {
  abs: [1, Math.abs],
  round: [1, Math.round],
  floor: [1, Math.floor],
  ceil: [1, Math.ceil],
  sqrt: [1, Math.sqrt],
  pow: [2, Math.pow],
  min: [-1, Math.min], // -1 = one or more arguments
  max: [-1, Math.max],
}

export const DATA_USED = [
  { value: 'today', label: "Today's Entry", hint: "that row's date" },
  { value: 'latest', label: 'Most Recent', hint: "the athlete's latest recorded value" },
  { value: 'max', label: 'Max All-Time', hint: "the athlete's highest value ever" },
]

// A test's variable: its name, lowercased, letters and digits only —
// "Fly 10" → fly10, "Back Sq" → backsq, "Jump" → jump. Prefixed with "t"
// if that would start with a digit or clash with a function name.
export function testVariable(metric) {
  let v = String(metric.label || metric.key).toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!v || /^[0-9]/.test(v) || Object.hasOwn(FORMULA_FUNCS, v)) v = 't' + v
  return v
}

// Whitelist: numbers, letters (names are checked one by one below), the
// operators + - * / %, parentheses, commas (function arguments) and spaces.
const ALLOWED = /^[0-9a-zA-Z_.+\-*/%(),\s]*$/

function tokenize(src) {
  const tokens = []
  const re = /\s*(?:(\d+\.?\d*|\.\d+)|([a-zA-Z_][a-zA-Z0-9_]*)|([+\-*/%(),]))/y
  let pos = 0
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break
    re.lastIndex = pos
    const m = re.exec(src)
    if (!m) throw new Error(`Can't read "${src.slice(pos).trim()}"`)
    if (m[1] != null) tokens.push({ t: 'num', v: parseFloat(m[1]) })
    else if (m[2] != null) tokens.push({ t: 'name', v: m[2].toLowerCase() })
    else tokens.push({ t: 'op', v: m[3] })
    pos = re.lastIndex
  }
  return tokens
}

// Parses to a small tree once; evaluate it per row. Grammar:
//   expr    := term (('+'|'-') term)*
//   term    := unary (('*'|'/'|'%') unary)*
//   unary   := ('+'|'-') unary | postfix
//   postfix := primary ('%')*          — "90%" = 0.9 when % isn't followed by a value
//   primary := number | variable | func '(' expr (',' expr)* ')' | '(' expr ')'
function parse(tokens, variable, otherVars) {
  let i = 0
  const peek = () => tokens[i]
  const isOp = (v) => peek()?.t === 'op' && peek().v === v
  const startsValue = (tok) => tok && (tok.t === 'num' || tok.t === 'name' || (tok.t === 'op' && (tok.v === '(' || tok.v === '-' || tok.v === '+')))

  function expr() {
    let node = term()
    while (isOp('+') || isOp('-')) {
      const op = tokens[i++].v
      node = { op, a: node, b: term() }
    }
    return node
  }
  function term() {
    let node = unary()
    while (isOp('*') || isOp('/') || (isOp('%') && startsValue(tokens[i + 1]))) {
      const op = tokens[i++].v
      node = { op, a: node, b: unary() }
    }
    return node
  }
  function unary() {
    if (isOp('-')) { i++; return { op: 'neg', a: unary() } }
    if (isOp('+')) { i++; return unary() }
    return postfix()
  }
  function postfix() {
    let node = primary()
    while (isOp('%') && !startsValue(tokens[i + 1])) { i++; node = { op: 'pct', a: node } }
    return node
  }
  function primary() {
    const tok = tokens[i++]
    if (!tok) throw new Error('The formula ends too early')
    if (tok.t === 'num') return { num: tok.v }
    if (tok.t === 'op' && tok.v === '(') {
      const node = expr()
      if (!isOp(')')) throw new Error('Missing a closing )')
      i++
      return node
    }
    if (tok.t === 'name') {
      if (tok.v === variable) return { variable: true }
      if (Object.hasOwn(FORMULA_FUNCS, tok.v)) {
        if (!isOp('(')) throw new Error(`${tok.v} needs ( ) — e.g. ${tok.v}(${variable})`)
        i++
        const args = [expr()]
        while (isOp(',')) { i++; args.push(expr()) }
        if (!isOp(')')) throw new Error(`Missing a closing ) after ${tok.v}(`)
        i++
        const [arity] = FORMULA_FUNCS[tok.v]
        if (arity > 0 && args.length !== arity) throw new Error(`${tok.v} takes ${arity} value${arity > 1 ? 's' : ''}`)
        return { fn: tok.v, args }
      }
      if (otherVars.has(tok.v)) throw new Error(`This formula can only use "${variable}" — "${tok.v}" is a different test`)
      throw new Error(`Unknown name "${tok.v}" — this formula can only use "${variable}"`)
    }
    throw new Error(`Unexpected "${tok.v}"`)
  }

  const tree = expr()
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i].v}"`)
  return tree
}

// → { ok: true, run(x) } or { ok: false, error }. run returns null for
// missing input or a result that isn't a real number (÷0, √ of a negative).
export function compileFormula(expr, variable, otherVars = new Set()) {
  const src = String(expr || '').trim()
  if (!src) return { ok: false, error: 'Type a formula' }
  if (!ALLOWED.test(src)) {
    return { ok: false, error: 'Only numbers, + − * / % ( ), and abs, round, floor, ceil, sqrt, pow, min, max are allowed' }
  }
  try {
    const tree = parse(tokenize(src), variable.toLowerCase(), otherVars)
    const ev = (n, x) => {
      if ('num' in n) return n.num
      if (n.variable) return x
      if (n.fn) return FORMULA_FUNCS[n.fn][1](...n.args.map((a) => ev(a, x)))
      const a = ev(n.a, x)
      switch (n.op) {
        case 'neg': return -a
        case 'pct': return a / 100
        case '+': return a + ev(n.b, x)
        case '-': return a - ev(n.b, x)
        case '*': return a * ev(n.b, x)
        case '/': return a / ev(n.b, x)
        case '%': return a % ev(n.b, x)
        default: return NaN
      }
    }
    return {
      ok: true,
      run(x) {
        if (x == null || Number.isNaN(Number(x))) return null
        const r = ev(tree, Number(x))
        return Number.isFinite(r) ? Math.round(r * 100) / 100 : null
      },
    }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

// The value a formula reads for one athlete. `values` is that athlete's
// [{date, value}] for the anchor test (already including any unsaved typed
// value for the grid's date). Missing → null (shown as "—").
export function pickValue(values, dataUsed, date) {
  const real = values.filter((v) => v.value != null && !Number.isNaN(Number(v.value)))
  if (dataUsed === 'today') return real.find((v) => v.date === date)?.value ?? null
  if (!real.length) return null
  if (dataUsed === 'latest') return real.reduce((a, b) => (b.date > a.date ? b : a)).value
  if (dataUsed === 'max') return Math.max(...real.map((v) => Number(v.value)))
  return null
}

export const showFormulaResult = (v) => (v == null ? '—' : String(v))
