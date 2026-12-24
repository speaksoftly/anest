import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
test('the command prints a digest with problems first', () => {
  assert.equal(execFileSync('node', ['src/digest.js', 'sample.txt'], { encoding: 'utf8' }),
`# Feedback digest

## Problems (2)
- Export button does nothing on Safari (Li, 2026-12-01)
- Export fails | even for small files (Sam, 2026-12-03)

## Praise (1)
- I love the new dark theme! (Ana, 2026-12-02)
`)
})
test('a missing file gives a readable error', () => {
  const r = spawnSync('node', ['src/digest.js', 'nope.txt'], { encoding: 'utf8' })
  assert.equal(r.status, 1); assert.match(r.stderr, /nope\.txt/); assert.doesNotMatch(r.stderr, /at .*:\d+:\d+/)
})
