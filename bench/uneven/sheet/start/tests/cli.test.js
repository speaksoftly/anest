import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const eq = assert.deepEqual
const dir = mkdtempSync(join(tmpdir(), 'calcsheet-')), file = (n, text) => { writeFileSync(join(dir, n), text); return join(dir, n) }
const run = (...a) => { const r = spawnSync(process.execPath, ['src/calcsheet.js', ...a], { encoding: 'utf8' }); return [r.status, r.stdout, r.stderr] }
after(() => rmSync(dir, { recursive: true, force: true }))
test('calculates', () => {
  const f = file('a.csv', 'item,price\nTea,2.5\nSum,=SUM(B2:B2)*2\n')
  eq(run(f), [0, 'item,price\nTea,2.5\nSum,5\n', ''])
  eq(run(f, '--set', 'B2==1+2', '--format', 'B2:B3=0.00', '--markdown'), [0, '| item | price |\n| --- | ---: |\n| Tea | 3.00 |\n| Sum | 6.00 |\n', ''])
})
test('usage', () => { const r = run(); eq(r[0], 2); assert.match(r[2], /^Usage: calcsheet <file.csv>/) })
