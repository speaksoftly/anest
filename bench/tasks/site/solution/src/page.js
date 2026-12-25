export function page(text) {
  text = text.replace(/\r\n/g, '\n'); const o = {}
  if (/^---\n/.test(text)) { const m = /^---\n([\s\S]*?\n)??---(?:\n|$)/.exec(text); if (!m) throw new Error('Unclosed header'); for (const l of (m[1] ?? '').split('\n')) { const i = l.indexOf(':'); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).trim() } text = text.slice(m[0].length) }
  return { title: o.title ?? /^# (.+)$/m.exec(text)?.[1].trim() ?? 'Untitled', order: Number(o.order ?? 0), draft: o.draft === 'true', body: text.replace(/^(\s*\n)+/, '') }
}
