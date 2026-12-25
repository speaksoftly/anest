// What the owner wants of every agent in every project: one text file in their home folder, which they
// can also edit by hand. It goes along with every claim and every plan, whatever the agent's vendor.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { MapError, looksSecret } from './map.ts'

const MOST = 4000
export const alwaysFile = () => join(process.env.ANEST_HOME || join(homedir(), '.anest'), 'always.md')

export function always(): string {
  try { return existsSync(alwaysFile()) ? readFileSync(alwaysFile(), 'utf8').replace(/^\uFEFF/, '').trim().slice(0, MOST) : '' } catch { return '' }
}
export function setAlways(text: string) {
  if (looksSecret(text)) throw new MapError('secret', 'Not saved: this looks like a password or key, and every agent would read it.')
  if (text.trim().length > MOST) throw new MapError('too_long', `Not saved: keep it under ${MOST} characters, because every agent reads all of it every time.`)
  mkdirSync(dirname(alwaysFile()), { recursive: true })
  writeFileSync(alwaysFile(), text.trim() ? `${text.trim()}\n` : '')
}
/** As a part of what an agent is told. */
export const standing = (text = always()) => text && `The owner wants this in every project. Follow it unless the task itself says otherwise:\n${text}`
