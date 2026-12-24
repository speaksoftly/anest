import { test } from 'node:test'
import assert from 'node:assert/strict'
import { entries } from '../src/entries.js'
const row = { date: '2026-12-01', client: ' Acme ', hours: '1:30', rate: '100' }
test('validates and converts', () => {
  assert.deepEqual(entries([row]), [{ date: '2026-12-01', client: 'Acme', minutes: 90, rate: 10000 }])
  assert.throws(() => entries([row, { ...row, date: '2026-02-30' }]), { message: 'Row 2: bad date' })
})
