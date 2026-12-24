export function tokens(text) {
  const out = [], re = /\s+|((?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)|([a-z]+)|([-+*/^(),])/iy
  while (re.lastIndex < text.length) {
    const at = re.lastIndex, m = re.exec(text)
    if (!m) throw new Error(`Unexpected "${text[at]}" at ${at}`)
    if (m[1]) out.push({ type: 'number', value: Number(m[1]) }); else if (m[2]) out.push({ type: 'name', value: m[2] }); else if (m[3]) out.push({ type: 'op', value: m[3] })
  }
  return out
}
