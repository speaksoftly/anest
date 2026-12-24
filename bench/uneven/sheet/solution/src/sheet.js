import { expandRange, formatRef, parseRef } from './refs.js'
import { parse, references } from './formula.js'
import { call, toNumber, toText } from './functions.js'
import { order } from './order.js'
const err = error => ({ error }), isErr = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const same = (a, b) => a === b || (isErr(a) && isErr(b) && a.error === b.error)
const rank = v => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2
function compare(a, b) {
  const blank = o => typeof o === 'string' ? '' : typeof o === 'boolean' ? false : 0
  if (a === null) a = blank(b)
  if (b === null) b = blank(a)
  if (rank(a) !== rank(b)) return rank(a) - rank(b)
  if (typeof a === 'string') { a = a.toLowerCase(); b = b.toLowerCase() }
  return a < b ? -1 : a > b ? 1 : 0
}
const TEST = { '=': c => c === 0, '<>': c => c !== 0, '<': c => c < 0, '<=': c => c <= 0, '>': c => c > 0, '>=': c => c >= 0 }
const finite = n => Number.isFinite(n) ? n : err('#NUM!')
export class Sheet {
  #cells = new Map()
  #name(ref) { return formatRef(parseRef(ref)) }
  get(ref) { return this.#cells.get(this.#name(ref))?.value ?? null }
  input(ref) { return this.#cells.get(this.#name(ref))?.input ?? '' }
  refs() { return [...this.#cells.keys()].map(r => [r, parseRef(r)]).sort(([, a], [, b]) => a.row - b.row || a.col - b.col).map(([r]) => r) }
  set(ref, input) { return this.setAll([[ref, input]]) }
  setAll(entries) {
    const old = new Map([...this.#cells].map(([k, c]) => [k, c.value])), changed = new Set()
    for (const [ref, input] of entries) {
      const name = this.#name(ref); changed.add(name)
      if (input === '') { this.#cells.delete(name); continue }
      const cell = { input, value: null, needs: [] }
      if (input[0] === '=' && input.length > 1) {
        try { cell.ast = parse(input.slice(1)); cell.needs = references(cell.ast).flatMap(r => r.includes(':') ? expandRange(r) : [r]) } catch { cell.value = err('#ERROR!') }
      } else if (input[0] === "'") cell.value = input.slice(1)
      else if (/^(true|false)$/i.test(input)) cell.value = input.toLowerCase() === 'true'
      else { const n = input.trim() === '' ? input : toNumber(input); cell.value = isErr(n) ? input : n }
      this.#cells.set(name, cell)
    }
    const { order: todo, stuck } = order(new Map([...this.#cells].map(([k, c]) => [k, c.needs])))
    for (const k of stuck) this.#cells.get(k).value = err('#CYCLE!')
    for (const k of todo) { const c = this.#cells.get(k); if (c.ast) { const v = this.#value(c.ast); c.value = Array.isArray(v) ? err('#VALUE!') : v ?? 0 } }
    return [...new Set([...old.keys(), ...this.#cells.keys()])].filter(k => !same(old.get(k) ?? null, this.#cells.get(k)?.value ?? null))
  }
  #value(n) {
    switch (n.type) {
      case 'number': case 'text': case 'bool': return n.value
      case 'ref': return this.#cells.get(n.ref)?.value ?? null
      case 'range': return expandRange(`${n.from}:${n.to}`).map(r => this.#cells.get(r)?.value ?? null)
      case 'unary': case 'percent': { const x = this.#one(n.arg), v = isErr(x) ? x : toNumber(x); return isErr(v) ? v : n.type === 'percent' ? v / 100 : n.op === '-' ? 0 - v : v }
      case 'binary': return this.#binary(n)
      case 'call': return this.#call(n)
    }
  }
  #one(n) { const v = this.#value(n); return Array.isArray(v) ? err('#VALUE!') : v }
  #binary({ op, left, right }) {
    const a = this.#one(left), b = this.#one(right)
    if (isErr(a)) return a
    if (isErr(b)) return b
    if (op === '&') return toText(a) + toText(b)
    if (TEST[op]) return TEST[op](compare(a, b))
    const x = toNumber(a), y = toNumber(b)
    if (isErr(x)) return x
    if (isErr(y)) return y
    if (op === '/' && y === 0) return err('#DIV/0!')
    return finite(op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : x ** y)
  }
  #call({ name, args }) {
    if (name === 'IF') {
      if (args.length < 2 || args.length > 3) return err('#VALUE!')
      const c = this.#one(args[0]), t = isErr(c) ? c : toNumber(c)
      return isErr(t) ? t : t ? this.#one(args[1]) : args[2] ? this.#one(args[2]) : false
    }
    if (name === 'IFERROR') { if (args.length !== 2) return err('#VALUE!'); const v = this.#one(args[0]); return isErr(v) ? this.#one(args[1]) : v }
    return call(name, args.map(a => this.#value(a)))
  }
}
