import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layout } from '../src/layout.js'
test('marks the current page', () => {
  const h = layout({ title: 'A<', html: '<p>x</p>', nav: [{ title: 'A<', path: 'a.html' }, { title: 'B', path: 'b.html' }], current: 'a.html' })
  assert.match(h, /^<!doctype html>/i); assert.match(h, /<title>A&lt;<\/title>/); assert.match(h, /<a href="a.html" aria-current="page">A&lt;<\/a>/); assert.match(h, /<a href="b.html">B<\/a>/); assert.match(h, /<main>\s*<p>x<\/p>\s*<\/main>/)
})
