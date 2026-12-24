import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('prints invoices', () => {
  const f = join(tmpdir(), `t-${process.pid}.csv`)
  writeFileSync(f, 'date,client,hours,rate\n2026-12-01,Acme,1.5,100\n')
  const r = spawnSync('node', ['src/invoice.js', f, '2026-12', '--tax', '20'], { encoding: 'utf8' })
  assert.equal(r.stdout, 'Acme: 1:30 h, net 150.00, tax 30.00, total 180.00\nTotal: 180.00\n')
})
