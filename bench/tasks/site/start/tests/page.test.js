import { test } from 'node:test'
import assert from 'node:assert/strict'
import { page } from '../src/page.js'
test('reads the header and the body', () => {
  assert.deepEqual(page('---\ntitle: Hi: there\norder: 2\n---\n\nText'), { title: 'Hi: there', order: 2, draft: false, body: 'Text' })
  assert.equal(page('x\n\n# Head\n').title, 'Head')
  assert.throws(() => page('---\ntitle: x'), { message: 'Unclosed header' })
})
