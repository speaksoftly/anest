import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/diff.js'

const eq = assert.deepEqual
test('lines', () => eq(m.diffLines('a\nb\nc', 'a\nx\nc'), [{ op: ' ', line: 'a' }, { op: '-', line: 'b' }, { op: '+', line: 'x' }, { op: ' ', line: 'c' }]))
test('there and back', () => { const p = m.unified('a\nb\nc', 'a\nx\nc'); eq(p, '@@ -1,3 +1,3 @@\n a\n-b\n+x\n c'); eq(m.applyPatch('a\nb\nc', p), 'a\nx\nc') })
