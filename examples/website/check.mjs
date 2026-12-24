// node site-check/check.mjs <part>: what each part of the website must have.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
const PAGES = ['index.html', 'how.html', 'start.html'], part = process.argv[2]
const read = f => { assert.ok(existsSync(`site/${f}`), `site/${f} is missing`); return readFileSync(`site/${f}`, 'utf8') }
const text = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const has = (html, ...words) => { for (const w of words) assert.ok(text(html).includes(w), `The page doesn't say "${w}"`) }

function page(f) {
  const h = read(f)
  assert.match(h, /^<!doctype html>/i); assert.match(h, /<html[^>]+lang="zh-CN"/); assert.match(h, /<meta[^>]+name="viewport"/)
  assert.match(h, /<title>[^<]*Anest[^<]*<\/title>/); assert.match(h, /<meta[^>]+name="description"[^>]+content="[^"]{20,}"/)
  assert.equal((h.match(/<h1[\s>]/g) ?? []).length, 1, `${f} needs exactly one h1`)
  assert.match(h, /<link[^>]+href="style\.css"/); assert.match(h, /<nav[\s>]/); assert.match(h, /<main[\s>]/); assert.match(h, /<footer[\s>]/)
  for (const p of PAGES) assert.ok(h.includes(`href="${p}"`), `${f} doesn't link to ${p}`)
  assert.ok(!/(src|href)="(https?:)?\/\//.test(h.replace(/<a\s[^>]*>/g, '')), `${f} loads something from another site`)
  assert.ok(!/<script[^>]+type="module"/.test(h), `${f} uses a module script, which doesn't run when the page is opened as a file`)
  for (const i of h.match(/<img[^>]*>/g) ?? []) assert.match(i, /\salt="/, 'An image has no alt')
  assert.ok(!/用户评价|客户评价|行业第一|领先的|数万用户|官方出品/.test(text(h)), `${f} claims something that is not in the facts`)
  return h
}
const parts = {
  style() {
    const c = read('style.css')
    assert.match(c, /prefers-color-scheme:\s*dark/); assert.match(c, /prefers-reduced-motion/); assert.match(c, /:focus-visible/)
    assert.match(c, /@media[^{]*max-width/); assert.ok(!/@import|url\(["']?(https?:)?\/\//.test(c), 'style.css loads something from another site')
    for (const s of ['.button', '.steps', '.card', 'nav', 'footer', 'pre']) assert.ok(c.includes(s), `style.css has no ${s}`)
  },
  home() {
    const h = page('index.html')
    has(h, 'orca plugin install speaksoftly/anest', '目标地图', '共享', '公开测试版', '免费', 'Claude Code', 'Codex', 'OpenCode', '模拟')
    assert.match(h, /<svg[\s>]/, 'The first screen needs a drawing of the goal map'); assert.match(h, /class="[^"]*\bbutton\b/)
  },
  how() {
    const h = page('how.html')
    has(h, '事实', '死路', '决定', '交接', '认领', '检查')
    assert.match(h, /<script[^>]+src="map\.js"/); assert.match(h, /<button/); assert.match(h, /aria-live="polite"/)
  },
  start() {
    const h = page('start.html')
    has(h, 'orca plugin install speaksoftly/anest', '1.4.276', '22.18', 'Git', '启动', '打开成果')
    assert.match(h, /<ol/); assert.ok((h.match(/<li/g) ?? []).length >= 4)
  },
  // The small model behind the demo, without a browser.
  async map() {
    const createMap = new Function(read('map.js') + '\nreturn createMap')()
    const m = createMap([{ key: 'a' }, { key: 'b' }, { key: 'c', needs: ['a', 'b'] }])
    assert.equal(m.state('c'), 'waiting'); assert.equal(m.claim('one'), 'a'); assert.equal(m.claim('two'), 'b'); assert.equal(m.claim('three'), null)
    assert.equal(m.state('a'), 'working')
    m.finish('a', false); assert.equal(m.state('a'), 'ready'); assert.equal(m.claim('two'), 'a', 'whoever is free may continue a failed gap')
    m.finish('a', true); assert.equal(m.state('c'), 'waiting'); m.finish('b', true); assert.equal(m.state('c'), 'ready')
    assert.equal(m.claim('one'), 'c'); m.finish('c', true); assert.equal(m.done(), true)
  },
  all() {
    for (const f of PAGES) for (const [, to] of page(f).matchAll(/href="([^"#:]+)(?:#[^"]*)?"/g)) assert.ok(existsSync(`site/${to}`), `${f} links to ${to}, which is missing`)
    const nav = PAGES.map(f => /<nav[\s\S]*?<\/nav>/.exec(read(f))[0].replace(/\s*aria-current="page"/, '').replace(/\s+/g, ' '))
    assert.ok(nav.every(n => n === nav[0]), 'The navigation differs between pages')
    for (const f of PAGES) assert.match(read(f), new RegExp(`<a[^>]*(href="${f}"[^>]*aria-current="page"|aria-current="page"[^>]*href="${f}")`), `${f} doesn't mark itself in the navigation`)
  },
}
await parts[part]()
console.log('OK')
