// A stand-in for an agent's command-line program that also starts on Windows, where such programs
// are .cmd files. It prints the given lines after reading its task, and keeps its arguments.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function fakeCli(extra = '') {
  const dir = mkdtempSync(join(tmpdir(), 'fake-')), windows = process.platform === 'win32'
  const js = join(dir, 'cli.mjs'), command = join(dir, windows ? 'cli.cmd' : 'cli')
  writeFileSync(join(dir, 'lines'), '')
  writeFileSync(js, `import { readFileSync, writeFileSync } from 'node:fs'
const at = f => new URL(f, import.meta.url)
writeFileSync(at('./args'), process.argv.slice(2).join(' '))
process.stdin.resume().on('end', () => { process.stdout.write(readFileSync(at('./lines'), 'utf8')) })
${extra}
`)
  writeFileSync(command, windows ? '@node "%~dp0cli.mjs" %*\r\n' : '#!/bin/sh\nexec node "$(dirname "$0")/cli.mjs" "$@"\n')
  chmodSync(command, 0o755)
  return {
    dir, command,
    say: (...lines: object[]) => writeFileSync(join(dir, 'lines'), lines.map(l => `${JSON.stringify(l)}\n`).join('')),
    args: () => readFileSync(join(dir, 'args'), 'utf8'),
  }
}
