const HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const show = v => v === null || v === undefined ? '' : String(v)
function parse(text) {
  const root = { body: [] }, open = [root]; let at = 0, into = root.body
  for (const m of text.matchAll(/\{\{\{\s*([^{}]*?)\s*\}\}\}|\{\{!([\s\S]*?)\}\}|\{\{\s*([^{}]*?)\s*\}\}/g)) {
    if (m.index > at) into.push({ text: text.slice(at, m.index) })
    at = m.index + m[0].length
    if (m[2] !== undefined) continue
    if (m[1] !== undefined) { into.push({ raw: m[1] }); continue }
    const tag = m[3], b = /^#(if|each)\s+(\S+)$/.exec(tag), top = open.at(-1)
    if (b) { const n = { kind: b[1], path: b[2], body: [], other: null }; into.push(n); open.push(n); into = n.body }
    else if (tag === 'else') { if (!top.kind || top.other) throw new Error('Unexpected {{else}}'); into = top.other = [] }
    else if (/^\/(if|each)$/.test(tag)) { if (top.kind !== tag.slice(1)) throw new Error(`Unexpected {{${tag}}}`); open.pop(); into = open.at(-1).other ?? open.at(-1).body }
    else if (/^[#/]/.test(tag)) throw new Error(`Unexpected {{${tag}}}`)
    else into.push({ path: tag })
  }
  if (open.length > 1) throw new Error(`Unclosed {{#${open.at(-1).kind}}}`)
  if (at < text.length) into.push({ text: text.slice(at) })
  return root.body
}
const own = (o, k) => o !== null && o !== undefined && Object.hasOwn(Object(o), k)
function look(path, scopes) {
  if (path === '@index') return scopes.at(-1).index
  const [first, ...rest] = path.split('.')
  let v = first === 'this' ? scopes.at(-1).value : scopes.findLast(s => own(s.value, first))?.value[first]
  for (const k of rest) v = own(v, k) ? v[k] : undefined
  return v
}
function run(nodes, scopes) {
  return nodes.map(n => {
    if (n.text !== undefined) return n.text
    if (n.raw !== undefined) return show(look(n.raw, scopes))
    const v = look(n.path, scopes)
    if (!n.kind) return show(v).replace(/[&<>"']/g, c => HTML[c])
    if (n.kind === 'if') return run((Array.isArray(v) ? v.length : v) ? n.body : n.other ?? [], scopes)
    return Array.isArray(v) && v.length ? v.map((value, index) => run(n.body, [...scopes, { value, index }])).join('') : run(n.other ?? [], scopes)
  }).join('')
}
export const render = (text, data = {}) => run(parse(text), [{ value: data }])
