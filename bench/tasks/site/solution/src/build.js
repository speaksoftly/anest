import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { page } from './page.js'
import { markdown } from './markdown.js'
import { layout } from './layout.js'
const [from, to] = process.argv.slice(2), fail = m => { console.error('Error: ' + m); process.exit(1) }
if (!existsSync(from)) fail(from + ' not found')
const ps = readdirSync(from).filter(f => f.endsWith('.md')).map(f => { try { return { ...page(readFileSync(join(from, f), 'utf8')), path: f.slice(0, -3) + '.html' } } catch (e) { fail(f + ': ' + e.message) } }).filter(p => !p.draft).sort((a, b) => a.order - b.order || (a.title < b.title ? -1 : 1))
const done = ps.map(p => [p.path, layout({ title: p.title, html: markdown(p.body), nav: ps, current: p.path })])
mkdirSync(to, { recursive: true }); for (const [f, h] of done) writeFileSync(join(to, f), h)
console.log('Built ' + done.length + ' pages')
