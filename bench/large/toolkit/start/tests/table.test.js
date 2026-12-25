import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/table.js'

const eq = assert.deepEqual
test('columns', () => eq(m.table([{ name: 'Ann', n: 5 }, { name: 'Bo', n: 12 }]), 'name   n\n----  --\nAnn    5\nBo    12'))
test('wide characters', () => { eq(m.width('a中😀'), 5); eq(m.table([{ a: '中', b: 'x' }, { a: 'abc', b: null }]), 'a    b\n---  -\n中   x\nabc') })
