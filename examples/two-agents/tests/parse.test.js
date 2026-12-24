import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../src/parse.js'
test('parses lines, keeps pipes in the text, skips blanks and malformed lines', () => {
  assert.deepEqual(parse('2026-12-01 | Li | a | b\n\nnope\r\n2026-13-99 | X | bad date\n2026-12-02 | Ana | hi '), [
    { date: '2026-12-01', author: 'Li', text: 'a | b' }, { date: '2026-12-02', author: 'Ana', text: 'hi' }])
})
