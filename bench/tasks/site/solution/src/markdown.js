const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const inline = s => s.split(/(`[^`]+`)/).map(p => /^`.+`$/.test(p) ? '<code>' + esc(p.slice(1, -1)) + '</code>' : esc(p).replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => /^\s*javascript:/i.test(u) ? t : `<a href="${u}">${t}</a>`).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>')).join('')
export function markdown(text) {
  const out = [], lines = text.split('\n'); let buf = []
  const flush = () => { if (!buf.length) return; const h = /^(#{1,3}) (.*)/.exec(buf[0]); if (h && buf.length === 1) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); else if (buf.every(l => l.startsWith('- '))) out.push('<ul>' + buf.map(l => '<li>' + inline(l.slice(2)) + '</li>').join('') + '</ul>'); else out.push('<p>' + inline(buf.join(' ')) + '</p>'); buf = [] }
  for (let i = 0; i < lines.length; i++) { if (lines[i].startsWith('```')) { flush(); const c = []; while (++i < lines.length && !lines[i].startsWith('```')) c.push(lines[i]); out.push('<pre><code>' + esc(c.join('\n')) + '</code></pre>') } else if (!lines[i].trim()) flush(); else buf.push(lines[i]) }
  flush(); return out.join('\n')
}
