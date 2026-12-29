// What agents of the "board" way share: a board of tasks, knowledge, and one main branch. Nobody leads.
// Agents run it inside their own clone: node board.mjs look | plan | add | take | done | drop | know | search | share
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const COMMON = new Set('a an and as at be by do edge case error fix for from function handle handling implement in is it missing more of on or other special support test that the to tool with'.split(' '))

export class Board {
  constructor(file) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA busy_timeout = 60000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS task (id INTEGER PRIMARY KEY, title TEXT UNIQUE COLLATE NOCASE, state TEXT DEFAULT 'open', who TEXT, note TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS know (id INTEGER PRIMARY KEY, who TEXT, text TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS edit (who TEXT, file TEXT, PRIMARY KEY (who, file));
      CREATE TABLE IF NOT EXISTS log (at INTEGER, who TEXT, what TEXT);`)
  }
  log(who, what) { this.db.prepare('INSERT INTO log VALUES (?, ?, ?)').run(Date.now(), who, what) }
  tasks(state) { return this.db.prepare('SELECT * FROM task WHERE state = ? ORDER BY id').all(state) }
  add(who, title) {
    const r = this.db.prepare('INSERT OR IGNORE INTO task (title, at) VALUES (?, ?)').run(title, Date.now())
    if (r.changes) this.log(who, 'add')
    return this.db.prepare('SELECT * FROM task WHERE title = ?').get(title)
  }
  /** Tasks about the same thing in other words. A word that few tasks have says most. */
  like(title) {
    const words = t => new Set((t.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).map(w => w.length > 3 ? w.replace(/s$/, '') : w).filter(w => !COMMON.has(w)))
    const all = this.db.prepare('SELECT * FROM task').all().map(t => ({ t, w: words(t.title) })), mine = [...words(title)]
    const worth = Object.fromEntries(mine.map(w => [w, Math.log(1 + (all.length + 1) / (1 + all.filter(x => x.w.has(w)).length))]))
    const whole = mine.reduce((n, w) => n + worth[w], 0)
    return all.map(({ t, w }) => ({ t, n: mine.reduce((n, x) => n + (w.has(x) ? worth[x] : 0), 0) })).filter(x => whole && x.n / whole >= 0.12).sort((a, b) => b.n - a.n).slice(0, 6).map(x => x.t)
  }
  /** All or nothing, and only once, so nobody sees half a plan or adds a second one. Single tasks may be there before. */
  plan(who, titles) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const first = !this.db.prepare(`SELECT 1 FROM log WHERE what = 'plan'`).get()
      if (first) { const put = this.db.prepare('INSERT OR IGNORE INTO task (title, at) VALUES (?, ?)'); for (const t of titles) put.run(t, Date.now()); this.log(who, 'plan') }
      this.db.exec('COMMIT')
      return first
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  /** Every few minutes one share runs all tests, so a fault between parts doesn't stay unseen. */
  fullTurn(who) {
    this.db.exec('BEGIN IMMEDIATE')
    const last = this.db.prepare(`SELECT max(at) at FROM log WHERE what = 'full'`).get().at ?? 0, mine = Date.now() - last > FULL_MS
    if (mine) this.log(who, 'full')
    this.db.exec('COMMIT')
    return mine
  }
  /** Whoever holds a task and shares nothing for long loses it, so one agent can't keep the others waiting. */
  free() {
    const old = this.db.prepare(`SELECT id, who FROM task WHERE state = 'taken' AND max(at, coalesce((SELECT max(l.at) FROM log l WHERE l.who = task.who AND l.what = 'share'), 0)) < ?`).all(Date.now() - STUCK_MS)
    for (const t of old) if (this.db.prepare(`UPDATE task SET state = 'open', who = NULL, note = ? WHERE id = ? AND who = ? AND state = 'taken'`).run(`${t.who} had it for ten minutes and shared nothing`, t.id, t.who).changes) this.log(t.who, 'stuck')
  }
  /** One statement, so two agents can never both get the same task. */
  take(who, id) {
    const got = this.db.prepare(`UPDATE task SET state = 'taken', who = ?, at = ? WHERE id = ? AND state = 'open'`).run(who, Date.now(), id).changes === 1
    this.log(who, got ? 'take' : 'refused')
    return got
  }
  finish(who, id, note) { const r = this.db.prepare(`UPDATE task SET state = 'done', note = ?, at = ? WHERE id = ? AND who = ? AND state = 'taken'`).run(note, Date.now(), id, who).changes === 1; if (r) this.log(who, 'done'); return r }
  drop(who, id, note) { return this.db.prepare(`UPDATE task SET state = 'open', who = NULL, note = ?, at = ? WHERE id = ? AND who = ? AND state = 'taken'`).run(note, Date.now(), id, who).changes === 1 }
  /** An agent is gone: what it had is free again. */
  leave(who) {
    this.db.prepare(`UPDATE task SET state = 'open', who = NULL, note = 'its agent stopped before it was done' WHERE who = ? AND state = 'taken'`).run(who)
    this.db.prepare('DELETE FROM edit WHERE who = ?').run(who)
  }
  know(who, text) { this.db.prepare('INSERT INTO know (who, text, at) VALUES (?, ?, ?)').run(who, text, Date.now()); this.log(who, 'know') }
  knows(words = '') {
    const all = this.db.prepare('SELECT * FROM know ORDER BY id DESC').all(), w = words.toLowerCase().split(/\W+/).filter(Boolean)
    if (!w.length) return all
    return all.map(k => ({ k, n: w.filter(x => k.text.toLowerCase().includes(x)).length })).filter(x => x.n).sort((a, b) => b.n - a.n).map(x => x.k)
  }
  /** Who else is changing the same files, by what was changed and not shared yet. */
  editing(who, files) {
    this.db.exec('BEGIN IMMEDIATE')
    this.db.prepare('DELETE FROM edit WHERE who = ?').run(who)
    const put = this.db.prepare('INSERT OR IGNORE INTO edit VALUES (?, ?)')
    for (const f of files) put.run(who, f)
    this.db.exec('COMMIT')
    return this.db.prepare('SELECT e.who, e.file FROM edit e JOIN edit m ON m.file = e.file AND m.who = ? WHERE e.who <> ?').all(who, who)
  }
  counts() { return Object.fromEntries(this.db.prepare('SELECT what, count(*) n FROM log GROUP BY what').all().map(x => [x.what, x.n])) }
  close() { this.db.close() }
}

/** Tests that reach a changed file, through what they import or name. Running all of them at every share keeps many agents waiting. */
export function affected(dir, changed) {
  const list = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name).slice(dir.length + 1).replaceAll('\\', '/'))
    .filter(f => /\.(m?js|cjs)$/.test(f) && !/(^|\/)(node_modules|\.git|\.anest)\//.test(f))
  const all = new Set(list), names = new Map()
  for (const f of list) names.set(f, [...readFileSync(join(dir, f), 'utf8').matchAll(/['"`]([^'"`\n]*\.(?:m?js|cjs))['"`]/g)].flatMap(m => {
    const near = join(dirname(f), m[1]).replaceAll('\\', '/'), top = m[1].replace(/^(\.\.?\/)+/, '')
    return [near, top].filter(x => all.has(x))
  }))
  const hit = new Set(changed)
  // A folder that is read as a whole: whoever stands next to it or names it depends on all in it.
  for (const f of list) { const text = readFileSync(join(dir, f), 'utf8'); if (/readdir/.test(text) && changed.some(c => dirname(c) === dirname(f) || (c.startsWith(`${dirname(f)}/`) && text.includes(basename(dirname(c)))))) hit.add(f) }
  for (let grew = true; grew;) { grew = false; for (const [f, to] of names) if (!hit.has(f) && to.some(x => hit.has(x))) { hit.add(f); grew = true } }
  return [...hit].filter(f => all.has(f) && /(^|\/)(tests?\/|test[.-])|[._-]test\.(m?js|cjs)$/.test(f))
}

const FULL_MS = 3 * 60_000, STUCK_MS = 10 * 60_000
const HELP = `look                     the board: what is open, who does what, the newest knowledge
plan FILE                only for the first: all tasks at once, one title in each line
add "TITLE"              put a task on the board that somebody should do
take NUMBER|"TITLE"      make a task yours; a new title is added first
                         when tasks about the same thing exist you see them; --new after the title adds yours all the same
done NUMBER "NOTE"       it is finished and shared
drop NUMBER "NOTE"       give it back
know "TEXT"              tell everybody something they would otherwise find out again
search "WORDS"           look through all knowledge
share "WHAT CHANGED"     commit, merge the newest main, run the tests it touches, and put it on main
share NUMBER "NOTE"      the same, and that task of yours is done`

function main([cmd, ...words]) {
  const isNew = words.includes('--new'), anyway = words.includes('--anyway'), [a = '', ...rest] = words.filter(x => x !== '--new' && x !== '--anyway')
  let dir = process.cwd()
  while (!existsSync(join(dir, '.anest', 'board.json')) && dirname(dir) !== dir) dir = dirname(dir)
  const { db, me } = JSON.parse(readFileSync(join(dir, '.anest', 'board.json'), 'utf8')), board = new Board(db)
  const git = (...x) => execFileSync('git', ['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...x], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const tryGit = (...x) => { try { git(...x); return '' } catch (e) { return `${e.stdout}${e.stderr}`.trim() || 'failed' } }
  const merging = () => existsSync(join(dir, '.git', 'MERGE_HEAD'))
  // In the middle of a merge the status also shows what others did.
  const files = () => [...new Set([...(merging() ? '' : git('status', '--porcelain', '-uall')).split('\n').filter(Boolean).map(l => l.trim().replace(/^\S+\s+/, '')), ...git('diff', '--name-only', 'origin/main...HEAD').split('\n').filter(Boolean)])]
  const overlap = () => {
    const by = Map.groupBy(board.editing(me, files()), x => x.file)
    return [...by].slice(0, 8).map(([f, w]) => `Also changing ${f} right now: ${w.map(x => x.who).join(', ')}. Share small steps soon.`).join('\n')
  }
  const cut = (s, n) => s.length > n ? `${s.slice(0, n)}...` : s
  /** Nobody notices alone that two titles mean the same, so it is shown before a task is added. */
  const fresh = x => {
    if (isNew || board.db.prepare('SELECT 1 FROM task WHERE title = ?').get(x)) return
    const same = board.like(x)
    if (!same.length) return
    board.log(me, 'similar')
    say('Not added yet. These may be about the same:', ...same.map(t => `  ${t.id} ${t.title} (${t.state === 'taken' ? `in work by ${t.who === me ? 'you' : t.who}` : t.state})`), 'If one of them covers it, leave it to that one, or take that one if it is open. If yours is really something else, run the same again with --new at the end.')
    process.exit(1)
  }
  const find = x => /^#?\d+$/.test(x) ? board.db.prepare('SELECT * FROM task WHERE id = ?').get(Number(x.replace('#', ''))) : board.add(me, x)
  const say = (...x) => console.log(x.filter(Boolean).join('\n'))
  const need = x => { if (!x.trim()) { say(HELP); process.exit(1) } return x.trim() }
  if (cmd === 'look' || cmd === 'take') board.free()
  if (cmd === 'look') {
    const open = board.tasks('open'), taken = board.tasks('taken'), done = board.tasks('done')
    say(`You are ${me}.`, `Open: ${open.length || 'none'}`, ...open.slice(0, 40).map(t => `  ${t.id} ${t.title}${t.note ? ` (${cut(t.note, 200)})` : ''}`),
      'In work:', ...taken.map(t => `  ${t.id} ${t.title}: ${t.who === me ? 'you' : t.who}, ${Math.round((Date.now() - t.at) / 60_000)} min`),
      `Done: ${done.length}`, ...done.slice(-40).map(t => `  ${t.id} ${cut(t.title, 100)}${t.note ? `: ${cut(t.note, 160)}` : ''}`),
      'Newest knowledge:', ...board.knows().slice(0, 12).map(k => `  ${k.who}: ${cut(k.text, 400)}`), overlap())
  } else if (cmd === 'add') { fresh(need(a)); const t = board.add(me, need(a)); say(`Task ${t.id} is ${t.state}`) }
  else if (cmd === 'plan') {
    const titles = readFileSync(resolve(need(a)), 'utf8').split('\n').map(l => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim()).filter(Boolean)
    if (!titles.length) { say('That file has no titles'); process.exit(1) }
    if (!board.plan(me, titles)) { say('There is a plan already. Take a task from it.'); process.exit(1) }
    say(`${board.tasks('open').length} tasks are on the board`)
  } else if (cmd === 'take') {
    const mine = board.tasks('taken').find(t => t.who === me)
    if (mine) {
      // Whoever finds a gap tells the others at once, also when somebody else will do it.
      if (!/^#?\d+$/.test(need(a))) { fresh(a.trim()); const t = board.add(me, a.trim()); if (t.id !== mine.id && t.state === 'open') say(`Task ${t.id}, ${t.title}, is on the board now, for whoever is free. Don't do it on the side.`) }
      say(`You still have task ${mine.id}, ${mine.title}. Finish it with share ${mine.id} "NOTE", or give it back with drop. One at a time, so nothing waits for you.`); process.exit(1)
    }
    if (!/^#?\d+$/.test(need(a))) fresh(a.trim())
    const t = find(need(a))
    if (!t) { say('There is no such task'); process.exit(1) }
    if (!board.take(me, t.id)) { const n = find(String(t.id)); say(`Task ${t.id} is ${n.state === 'done' ? 'done' : `in work by ${n.who === me ? 'you' : n.who}`}. Take another one.`); process.exit(1) }
    const k = board.knows(t.title).slice(0, 6)
    say(`Task ${t.id} is yours: ${t.title}`, t.note, ...(k.length ? ['What others know about it:', ...k.map(x => `  ${x.who}: ${cut(x.text, 400)}`)] : []), overlap())
  } else if (cmd === 'done' || cmd === 'drop') {
    const t = find(need(a)), note = rest.join(' ')
    if (cmd === 'done' && files().length) { say('Share your work first: some of it is not on main yet.'); process.exit(1) }
    if (!t || !(cmd === 'done' ? board.finish(me, t.id, note) : board.drop(me, t.id, note))) { say('That task is not yours'); process.exit(1) }
    say('Recorded')
  } else if (cmd === 'know') { board.know(me, need([a, ...rest].join(' '))); say('Recorded') }
  else if (cmd === 'search') say(...board.knows(need(a)).slice(0, 15).map(k => `${k.who}: ${k.text}`), board.knows(a).length ? '' : 'Nothing recorded about that')
  else if (cmd === 'share') {
    const number = /^#?\d+$/.test(a) ? Number(a.replace('#', '')) : 0, what = need((number ? rest : [a, ...rest]).join(' '))
    if (number && !board.tasks('taken').some(t => t.id === number && t.who === me)) { say(`Task ${number} is not yours (any more). Nothing was shared. Look at the board; share without a number if your work is still needed.`); process.exit(1) }
    if (merging() && git('diff', '--name-only', '--diff-filter=U')) {
      // Files count as settled when no marker is left in them.
      const left = git('diff', '--name-only', '--diff-filter=U').split('\n').filter(f => existsSync(join(dir, f)) && /^(<{7}|>{7}) /m.test(readFileSync(join(dir, f), 'utf8')))
      if (left.length) { say(`Still in conflict: ${left.join(', ')}`); process.exit(1) }
    }
    git('add', '-A'); if (git('status', '--porcelain') || merging()) git('commit', '-qm', cut(what, 200))
    let tested = false
    for (let i = 0; i < 30; i++) {
      git('fetch', '-q', 'origin', 'main')
      const merged = tryGit('merge', '-q', '--no-edit', 'origin/main')
      if (merged) {
        const settle = git('diff', '--name-only', '--diff-filter=U')
        if (!settle) { tryGit('merge', '--abort'); board.log(me, 'failed'); say(`Could not merge, share again: ${merged.slice(0, 500)}`); process.exit(1) }
        board.log(me, 'conflict'); say('Others changed the same lines. Settle the conflicts in the files, keep what both wanted, then share again:', settle, overlap()); process.exit(1)
      }
      if (!tested) {
        const full = board.fullTurn(me), some = full ? [] : affected(dir, git('diff', '--name-only', 'origin/main', 'HEAD').split('\n').filter(Boolean))
        const t = !full && !some.length ? { status: 0, stdout: '', stderr: '' } : spawnSync(process.execPath, ['--test', ...(full ? [] : some)], { cwd: dir, encoding: 'utf8', timeout: 180_000, maxBuffer: 1 << 26 })
        if (t.status !== 0 && !anyway) { board.log(me, 'red'); say('Not shared: the tests fail with the newest main merged in. If the fault is not in your part and somebody else is on it, share again with --anyway.', (t.stdout + t.stderr).slice(-3000)); process.exit(1) }
        tested = true
      }
      const push = tryGit('push', '-q', 'origin', 'HEAD:main')
      if (!push) { git('fetch', '-q', 'origin', 'main'); board.log(me, 'share'); if (number) board.finish(me, number, cut(what, 400)); say(`On main now.${number ? ` Task ${number} is done.` : ''}`, overlap()); process.exit(0) }
      if (!/reject|fetch first|non-fast-forward|cannot lock|failed to update|incorrect old/i.test(push)) { say(push); process.exit(1) }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 + Math.random() * 900)
    }
    say('Main moved too often. Share again.'); process.exit(1)
  } else { say(HELP); process.exit(cmd ? 1 : 0) }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
