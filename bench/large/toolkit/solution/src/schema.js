const typeOf = v => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v
const is = (t, v) => t === 'integer' ? Number.isInteger(v) : typeOf(v) === t
export function equal(a, b) {
  if (typeOf(a) !== typeOf(b)) return false
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => equal(x, b[i]))
  if (typeOf(a) === 'object') { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(x => Object.hasOwn(b, x) && equal(a[x], b[x])) }
  return a === b
}
export function validate(schema, value) {
  const errors = []
  const at = (path, k) => typeof k === 'number' ? `${path}[${k}]` : path ? `${path}.${k}` : k
  const check = (s, v, path, out) => {
    const fail = (message, p = path) => out.push({ path: p, message })
    if (s.$ref) {
      const name = /^#\/definitions\/(.+)$/.exec(s.$ref)?.[1]
      if (!name || !Object.hasOwn(schema.definitions ?? {}, name)) throw new Error(`Unknown reference "${s.$ref}"`)
      return check(schema.definitions[name], v, path, out)
    }
    if (s.type !== undefined) { const types = [s.type].flat(); if (!types.some(t => is(t, v))) return fail(`must be ${types.join(' or ')}`) }
    if (s.enum && !s.enum.some(e => equal(e, v))) fail(`must be one of ${s.enum.map(e => JSON.stringify(e)).join(', ')}`)
    if (typeof v === 'number') {
      if (s.minimum !== undefined && v < s.minimum) fail(`must be at least ${s.minimum}`)
      if (s.maximum !== undefined && v > s.maximum) fail(`must be at most ${s.maximum}`)
    }
    if (typeof v === 'string') {
      const n = [...v].length
      if (s.minLength !== undefined && n < s.minLength) fail(`must have at least ${s.minLength} characters`)
      if (s.maxLength !== undefined && n > s.maxLength) fail(`must have at most ${s.maxLength} characters`)
      if (s.pattern !== undefined && !new RegExp(s.pattern, 'u').test(v)) fail(`must match ${s.pattern}`)
    }
    if (Array.isArray(v)) {
      if (s.minItems !== undefined && v.length < s.minItems) fail(`must have at least ${s.minItems} items`)
      if (s.uniqueItems && v.some((x, i) => v.slice(0, i).some(y => equal(x, y)))) fail('must not repeat items')
      if (s.items) v.forEach((x, i) => check(s.items, x, at(path, i), out))
    }
    if (typeOf(v) === 'object') {
      for (const k of s.required ?? []) if (!Object.hasOwn(v, k)) fail('is required', at(path, k))
      for (const [k, x] of Object.entries(s.properties ?? {})) if (Object.hasOwn(v, k)) check(x, v[k], at(path, k), out)
      if (s.additionalProperties === false) for (const k of Object.keys(v)) if (!Object.hasOwn(s.properties ?? {}, k)) fail('is not allowed', at(path, k))
    }
    if (s.anyOf && !s.anyOf.some(o => { const e = []; check(o, v, path, e); return !e.length })) fail('must match one of the alternatives')
  }
  check(schema, value, '', errors)
  return errors
}
