function braces(p) {
  let depth = 0, start = -1, parts = []
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '\\') { i++; continue }
    if (c === '{') { if (depth++ === 0) { start = i; parts = [i] } }
    else if (c === ',' && depth === 1) parts.push(i)
    else if (c === '}' && depth && --depth === 0) {
      if (parts.length < 2) continue
      parts.push(i)
      return parts.slice(1).flatMap((end, k) => braces(p.slice(0, start) + p.slice(parts[k] + 1, end) + p.slice(i + 1)))
    }
  }
  return [p]
}
const esc = c => c.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')
function source(p) {
  let out = '', first = true
  for (let i = 0; i < p.length; i++) {
    const c = p[i], dot = first ? '(?!\\.)' : ''
    if (first && p.startsWith('**/', i)) { out += '(?:(?!\\.)[^/]+/)*'; i += 2; continue }
    if (first && p.slice(i) === '**') { out += '(?!\\.)[^/]+(?:/(?!\\.)[^/]+)*'; break }
    first = c === '/'
    if (c === '*') { while (p[i + 1] === '*') i++; out += dot ? `${dot}[^/]*` : '[^/]*' }
    else if (c === '?') out += `${dot}[^/]`
    else if (c === '[' && p.indexOf(']', i + 2) > 0) {
      const end = p.indexOf(']', i + 2), body = p.slice(i + 1, end), not = body[0] === '!'
      out += `${dot}(?!/)[${not ? '^' : ''}${(not ? body.slice(1) : body).replace(/[\\\]^[]/g, '\\$&')}]`; i = end
    } else if (c === '\\' && i + 1 < p.length) out += esc(p[++i])
    else out += esc(c)
  }
  return out
}
export const matches = (pattern, path) => braces(pattern).some(p => new RegExp(`^${source(p)}$`, 's').test(path))
