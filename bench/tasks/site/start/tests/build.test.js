import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('builds a folder', () => {
  const d = mkdtempSync(join(tmpdir(), 's-')), out = join(d, 'out')
  writeFileSync(join(d, 'a.md'), '# Home\n\nHi')
  assert.equal(spawnSync('node', ['src/build.js', d, out], { encoding: 'utf8' }).stdout, 'Built 1 pages\n')
  assert.match(readFileSync(join(out, 'a.html'), 'utf8'), /<h1>Home<\/h1>\n<p>Hi<\/p>/)
})
