import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markdown } from '../src/markdown.js'
test('formats blocks and inline text', () => {
  assert.equal(markdown('# A & B\n\none\ntwo **bold**\n\n- x\n- `<y>`'), '<h1>A &amp; B</h1>\n<p>one two <strong>bold</strong></p>\n<ul><li>x</li><li><code>&lt;y&gt;</code></li></ul>')
})
