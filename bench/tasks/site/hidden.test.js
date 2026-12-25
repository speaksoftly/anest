import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
function build(files) {
  const d = mkdtempSync(join(tmpdir(), 's-')), out = join(d, 'deep', 'out')
  for (const [n, t] of Object.entries(files)) writeFileSync(join(d, n), t)
  const r = spawnSync('node', ['src/build.js', d, out], { encoding: 'utf8' })
  return { ...r, d, has: n => existsSync(join(out, n)), get: n => readFileSync(join(out, n), 'utf8') }
}
const md = t => /<main>\s*([\s\S]*?)\s*<\/main>/.exec(build({ 'x.md': t }).get('x.html'))[1]
test('navigation order and drafts', () => {
  const b = build({ 'z.md': '---\norder: 1\n---\n# Zed', 'b.md': '---\norder: 2\ntitle: Bee\n---\nx', 'a.md': '---\norder: 2\ntitle: Ant\n---\nx', 'd.md': '---\ndraft: true\ntitle: Dee\n---\nx', 'note.txt': 'no' })
  assert.equal(b.stdout.trim(), 'Built 3 pages'); assert.ok(!b.has('d.html'))
  assert.deepEqual([...b.get('a.html').matchAll(/<a href="([^"]+)"/g)].map(m => m[1]), ['z.html', 'a.html', 'b.html'])
})
test('one broken page writes nothing', () => { const b = build({ 'a.md': '# A', 'b.md': '---\ntitle: x' }); assert.equal(b.status, 1); assert.equal(b.stderr.trim(), 'Error: b.md: Unclosed header'); assert.ok(!b.has('a.html')) })
test('missing folder', () => { const r = spawnSync('node', ['src/build.js', 'nowhere', 'out'], { encoding: 'utf8' }); assert.equal(r.status, 1); assert.equal(r.stderr.trim(), 'Error: nowhere not found') })
for (const [name, text, want] of [
  ['code keeps blank lines and is not formatted', '```\na **b**\n\n<c>\n```', '<pre><code>a **b**\n\n&lt;c&gt;</code></pre>'],
  ['inline code is not formatted', '`**a**` *b*', '<p><code>**a**</code> <em>b</em></p>'],
  ['links are escaped', '[a & b](x?a=1&b="2")', '<p><a href="x?a=1&amp;b=&quot;2&quot;">a &amp; b</a></p>'],
  ['no script links', '[go](JavaScript:alert)', '<p>go</p>'],
  ['html is escaped', '<script>x</script>', '<p>&lt;script&gt;x&lt;/script&gt;</p>'],
  ['third level heading', '### a *b*', '<h3>a <em>b</em></h3>'],
]) test(name, () => assert.equal(md(text), want))
test('titles are escaped everywhere', () => { const h = build({ 'x.md': '---\ntitle: a "b" <c>\n---\nx' }).get('x.html'); assert.ok(!h.includes('<c>')) })
