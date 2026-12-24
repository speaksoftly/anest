import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const eq = assert.deepEqual
const dir = mkdtempSync(join(tmpdir(), 'report-')), file = (n, text) => { writeFileSync(join(dir, n), text); return join(dir, n) }
const run = (...a) => { const r = spawnSync(process.execPath, ['src/report.js', ...a], { encoding: 'utf8' }); return [r.status, r.stdout, r.stderr] }
after(() => rmSync(dir, { recursive: true, force: true }))
test('formats', () => {
  const f = file('a.csv', 'name,n\nAnn,5\nBo,12\n')
  eq(run(f), [0, 'name   n\n----  --\nAnn    5\nBo    12\n', ''])
  eq(run(f, '--query', 'select name where n > 5', '--format', 'json'), [0, '[\n  {\n    "name": "Bo"\n  }\n]\n', ''])
  eq(run(f, '--template', file('t.txt', '{{count}}:{{#each rows}}{{name}} {{/each}}')), [0, '2:Ann Bo ', ''])
})
test('usage', () => { const r = run(); eq(r[0], 2); assert.match(r[2], /^Usage: report <file.csv>/) })
