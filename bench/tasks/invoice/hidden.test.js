import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const d = mkdtempSync(join(tmpdir(), 'h-')), H = 'date,client,hours,rate\n'
let i = 0
const run = (text, ...a) => { const f = join(d, i++ + '.csv'); writeFileSync(f, text); const r = spawnSync('node', ['src/invoice.js', f, ...a], { encoding: 'utf8' }); return r.status ? r.stderr.trim() : r.stdout.trim() }
for (const [name, text, args, want] of [
  ['sorts and sums', H + '2026-12-02,Zed,2,50\n2026-12-01,Acme,0:45,80.40\n2026-12-03,Zed,0.25,50\n', ['2026-12'], 'Acme: 0:45 h, net 60.30, tax 0.00, total 60.30\nZed: 2:15 h, net 112.50, tax 0.00, total 112.50\nTotal: 172.80'],
  ['rounds each entry', H + '2026-12-01,A,0:01,0.90\n2026-12-02,A,0:01,0.90\n', ['2026-12'], 'A: 0:02 h, net 0.04, tax 0.00, total 0.04\nTotal: 0.04'],
  ['fractional tax', H + '2026-12-01,A,1,9.99\n', ['2026-12', '--tax', '7.5'], 'A: 1:00 h, net 9.99, tax 0.75, total 10.74\nTotal: 10.74'],
  ['quoted client over two lines', H + '2026-12-01,"Li, Wei\nLtd",1,1\n', ['2026-12'], 'Li, Wei\nLtd: 1:00 h, net 1.00, tax 0.00, total 1.00\nTotal: 1.00'],
  ['line number after a line break in quotes', H + '2026-12-01,"a\nb",1,1\n2026-12-01,x\n', ['2026-12'], 'Error: Line 4: expected 4 fields, found 2'],
  ['empty month', H + '2026-11-01,A,1,1\n', ['2026-12'], 'Nothing to invoice for 2026-12'],
  ['bad hours', H + '2026-12-01,A,1:75,1\n', ['2026-12'], 'Error: Row 1: bad hours'],
  ['zero hours', H + '2026-12-01,A,0,1\n', ['2026-12'], 'Error: Row 1: bad hours'],
  ['blank client', H + '2026-12-01, ,1,1\n', ['2026-12'], 'Error: Row 1: bad client'],
  ['bad rate', H + '2026-12-01,A,1,abc\n', ['2026-12'], 'Error: Row 1: bad rate'],
  ['first bad field wins', H + 'x,A,0,-1\n', ['2026-12'], 'Error: Row 1: bad date'],
  ['float cents', H + '2026-12-01,A,1,1.15\n2026-12-01,A,1,8.29\n', ['2026-12'], 'A: 2:00 h, net 9.44, tax 0.00, total 9.44\nTotal: 9.44'],
]) test(name, () => assert.equal(run(text, ...args), want))
test('unreadable file', () => { const r = spawnSync('node', ['src/invoice.js', 'nope.csv', '2026-12'], { encoding: 'utf8' }); assert.equal(r.status, 1); assert.equal(r.stderr.trim(), 'Error: Cannot read nope.csv') })
