// Commands by tool, and the files they find. What GNU prints is kept in hidden.json: LC_ALL=C node cases.mjs (coreutils 9.4)
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const long = 'The quick brown fox jumps over the lazy dog and then it goes back home to sleep for a very long time.\nShort line.\n\n  Indented paragraph starts here and it continues for quite some while so that it needs to be wrapped.\n  Second line of it.\n'
export const files = {
  a: 'pear 3\napple 10\nfig 2\napple 2\nPear 1\n\nbanana 10\n', b: 'apple\nbanana\ncherry\ndate\n', c: 'banana\ncherry\nelder\n', n: '10\n9\n-3\n2.5\n1e3\n0010\nabc\n\n+4\n',
  h: '2K\n1M\n500\n3G\n1.5K\n10\n', csv: 'id,name,x\n1,bob,q\n2,"al",\n3,,z\nnocomma\n', tab: 'a\tb\tc\n\tx\n12345678\ty\n  sp\n        eight\n    four\n', dup: 'a\na\nA\nb\nb\nb\nc\na\n', f: long,
  j1: '1 a x\n2 b y\n3 c z\n5 e v\n', j2: '1 A\n2 B\n2 BB\n4 D\n', nonl: 'one\ntwo\nthree', ten: Array.from({ length: 12 }, (_, i) => `line${i + 1}\n`).join(''), empty: '', ver: 'v1.10\nv1.9\nv1.2.3\nv1.2\n', mon: 'Mar 3\nJan 5\nfeb 1\nxyz 0\nDec 9\n', cn: 'x 1 5\ny 1 3\nx 2 1\n', bin: 'AB\u0001\n\u007fé\tz\\', sec: 'intro\n# one\nx\ny\n# two\nz\n# three\n', dag: 'a b\nb c\na d\nd c\n', cyc: 'a b\nb a\n', uni: 'aa 1\nbb 1\ncc 2\n', sq: 'a\n\n\n\nb\n\nc\n',
}
const list = `
sort a|sort -r a|sort -n n|sort -g n|sort -h h|sort -u a|sort -f a|sort -fu a|sort -k2n a|sort -k2,2n -k1,1 a|sort -k2nr,2 -k1r a|sort -s -k2,2n a|sort -t, -k2 csv|sort -t , -k3,3r -k1,1n csv|sort -V ver|sort -M mon|sort -c a|sort -c b|sort -C a|sort -m b c|sort b c -u|sort -b -k1.2,1.3 a|sort -k1.2 a|sort -d a|sort -i a|sort -nr <n|sort - b <c|sort -o out b c|sort -k0 a|sort --reverse --key=2,2 --numeric-sort a|sort -z a|sort -R -k9 --random-source=a empty|sort nosuch|sort -uk1,1 a|sort -k2,2 -k1,1 -t' ' cn|sort -k3n -k1 cn
uniq dup|uniq -c dup|uniq -d dup|uniq -u dup|uniq -i dup|uniq -ic dup|uniq -D dup|uniq --all-repeated=separate dup|uniq --all-repeated=prepend dup|uniq --group dup|uniq --group=both dup|uniq -f1 uni|uniq -s1 dup|uniq -w1 -c ten|uniq dup out|uniq -cd dup|uniq -f1 -c cn|uniq <dup
cut -d, -f2 csv|cut -d, -f1,3 csv|cut -d, -f2- csv|cut -d, -f-2 -s csv|cut -c1-3 a|cut -c2,4- a|cut -b1 b|cut -f2 tab|cut -d' ' -f1 --complement cn|cut -d, -f1,3 --output-delimiter=: csv|cut -c1,3-4 --output-delimiter=_ ten|cut a|cut -f0 a|cut -f3-1 a|cut -c-2 -f1 a|cut -d'' -f1 a|cut -f1,1-2 -d' ' cn|cut -c5- nonl|cut -d xy -f1 a
tr a-z A-Z <a|tr -d aeiou <a|tr -s a <dup|tr -cd '0-9\\n' <a|tr '[:lower:]' '[:upper:]' <a|tr -s '\\n' <sq|tr abc xy <b|tr -t abc xy <b|tr -c 'a-z\\n' _ <a|tr '[:space:]' '[_*]' <a|tr a-c '[x*2]z' <b|tr -ds a n <b|tr '\\141' Z <a|tr '[=a=]' b <b|tr z-a x <a|tr a <a|tr -d a b <a|tr '[:digit:]' x <a|tr -s '[:alpha:]' X <a|tr -C '[:alnum:]' '\\n' <cn|tr '\\n' ' ' <b
comm b c|comm -12 b c|comm -3 b c|comm -23 b c|comm --output-delimiter=, b c|comm --total b c|comm a b|comm --nocheck-order a b|comm -1 b - <c|comm b|comm -123 --total b c
join j1 j2|join -a1 j1 j2|join -a1 -a2 j1 j2|join -v1 j1 j2|join -v2 j1 j2|join -a1 -a2 -e- -o0,1.2,2.2 j1 j2|join -o auto -a1 -e X j1 j2|join -o1.3,2.1 j1 j2|join -t, csv csv|join -1 2 -2 1 j1 j2|join -i b c|join --header j1 j2|join -a3 j1 j2|join --check-order a b|join -j1 j1 j2|join -1 1 -2 1 j1 - <j2|join -a2 -o '1.1 2.2' j1 j2
paste b c|paste -d, b c|paste -s b|paste -s -d',;' b|paste - - <ten|paste -d'\\n' b c|paste -d'\\0' b c|paste -s -d, b c|paste b nonl|paste -d', ' b c b|paste - b - <c|paste empty b|paste -z b c
fold -w20 f|fold -s -w20 f|fold -w5 b|fold -5 b|fold -b -w4 tab|fold -w10 tab|fold -sw30 f|fold -w0 b|fold nonl -w2
expand tab|expand -t4 tab|expand -i tab|expand -t2,6,12 tab|expand -t 4,/8 tab|expand -t 4,+3 tab|expand -3 tab|expand -t0 tab
unexpand tab|unexpand -a tab|unexpand -t4 tab|unexpand --first-only -t4 tab|unexpand -a -t2 f|unexpand -t 3,7 tab
nl a|nl -ba a|nl -bn a|nl -bp^a a|nl -w3 -s: a|nl -nrz a|nl -nln a|nl -v5 -i5 a|nl -ba -l2 sq|nl -s'' b|nl -v-1 b|nl b c|nl -bx a
head ten|head -n3 ten|head -3 ten|head -n-3 ten|head -c5 ten|head -c-5 ten|head -n1 b c|head -q -n1 b c|head -v -n1 b|head -n1 nosuch b|head -c1K ten|head -n0 ten|head -z -n1 ten|head -n2x ten|head -c2b ten
tail ten|tail -n3 ten|tail -3 ten|tail -n+10 ten|tail -c5 ten|tail -c+5 b|tail +11 ten|tail -n1 b c|tail -q -n1 b c|tail -v -n1 b|tail -n1 nonl|tail -n0 b|tail -n1 nosuch b|tail -c-3 b|tail -1c b
wc a|wc -l a|wc -w a b|wc -c a|wc -m bin|wc -L f|wc -lc a|wc <a|wc -l <a|wc a b c|wc --total=always a|wc --total=only a b|wc --total=never a b|wc nosuch a|wc empty|wc -L tab|wc - <a
seq 5|seq 2 5|seq 1 2 10|seq 5 -1 1|seq 0 .5 2|seq -s, 5|seq -w 8 11|seq -w -2 1|seq -f %03g 3|seq -f 'x%.2fy' 1 3|seq 1 0|seq 1 0 3|seq 1.0 3|seq 0.1 0.1 0.5|seq -w 1 .5 3|seq a|seq|seq 1e2 101|seq -5 -3|seq -f %d 3|seq 1 .25 2|seq 999998 1000001
printf '%s\\n' a b c|printf '%d %d\\n' 1 2 3|printf %5.2f 3.14159|printf '%-5s|\\n' ab|printf '%05d\\n' -42|printf '%x %X %o\\n' 255 255 8|printf '\\t\\x41\\101\\n'|printf %b 'a\\nb\\tc'|printf '%b' 'ab\\cde' x|printf '%q\\n' 'a b'|printf '%q\\n' "it's"|printf '%c%c\\n' hello w|printf '%d\\n' "'A"|printf '%d\\n' 0x1f 010|printf '%d\\n' abc|printf '%d\\n' 12x|printf '%*d\\n' 6 42|printf '%.3s\\n' abcdef|printf '%e\\n' 12345.678|printf '%g %g\\n' 0.00001 1e10|printf '%s %s\\n' a|printf hi x|printf '%%\\n'|printf '%i\\n' -7|printf '%u\\n' 7|printf '%+d % d\\n' 5 5|printf '%#x %#o\\n' 255 8|printf|printf '%z'|printf 'a\\cb'
tac b|tac nonl|tac b c|tac -s. ver|tac -b -s l ten|tac -r -s '[0-9]' ver|tac empty|tac <b
fmt f|fmt -w40 f|fmt -40 f|fmt -s -w30 f|fmt -u b|fmt -t f|fmt -c f|fmt -w20 b|fmt -p'#' sec|fmt -w50 -g40 f
od b|od -c bin|od -x b|od -An -tx1 b|od -tc -An b|od -Ad -tu1 b|od -Ax -tx1z b|od -j2 -N4 -c b|od -td2 b|od -b b|od -tx1 -w8 b|od -to1 -v ten|od -a bin|od -tx4 b|od -An -td4 b|od -N0 b|od -tx1 sq dup|od -tf4 -N8 b
numfmt --to=iec 1024|numfmt --to=si 1500 999 1000000|numfmt --from=iec 2K 1M|numfmt --from=si 1.5K|numfmt --to=iec-i 4096|numfmt --from=auto 1Ki 1K|numfmt --from=iec <h|numfmt --field=2 --to=si <a|numfmt --to=iec --suffix=B 2048|numfmt --format=%.2f 3.14159|numfmt --format=%10d 5|numfmt --padding=8 5|numfmt --padding=-8 --to=si 5000|numfmt --round=down --to=si 1999|numfmt --grouping 1234567|numfmt --header --from=iec <h|numfmt abc|numfmt --invalid=ignore --to=si abc 2000|numfmt --to-unit=1000 5000|numfmt --from-unit=512 4|numfmt -d, --field=1 --to=si --invalid=warn <csv|numfmt --to=iec 1025 10000 1048575
tsort dag|tsort cyc|tsort empty|tsort b|tsort <dag
csplit sec '/^#/'|csplit sec '/^#/' '{*}'|csplit -s sec 3|csplit -f part -n3 sec '/two/'|csplit sec '%two%'|csplit sec '/^#/+1'|csplit -z sec '/^#/' '{1}'|csplit sec 99|csplit -k sec 3 99|csplit -b %d.txt sec 2 4|csplit --suppress-matched sec '/^#/' '{*}'
split -l5 ten|split -l5 ten p-|split -b10 ten|split -d -l4 ten|split -a3 -l6 ten|split -n3 ten|split -n l/3 ten|split -n2/3 ten|split -C20 ten|split --additional-suffix=.txt -l6 ten|split --numeric-suffixes=5 -l6 ten|split -x -l6 ten|split -5 ten|split -l0 ten|split -n r/2 ten|split -t l -l3 ten
cksum b|cksum b c|cksum <b|cksum -a md5 b|cksum -a sha256 b|cksum -a sha1 --untagged b|cksum -a bsd b|cksum -a sysv b|cksum nosuch|cksum -a sha256 --base64 b|cksum empty|cksum -a bsd b c
base32 b|base32 -w10 b|base32 -w0 b|base32 empty|base32 -d nope|base32 <nonl
basename /usr/lib/x.so|basename /usr/lib/x.so .so|basename /|basename a/b/|basename -a a/b c/d|basename -s .c a.c b/d.c|basename .so .so|basename|basename a b c|basename -z a/b|basename ''|basename //a//
dirname /usr/lib/|dirname a|dirname /|dirname a/b c/d/e|dirname //a|dirname a//b//|dirname|dirname -z a/b
expr 1 + 2|expr 2 '*' 3 + 4|expr 7 / 2|expr 7 % 4|expr 1 - 5|expr 3 '<' 10|expr abc '<' abd|expr 10 = 10|expr abcabc : 'a.*b'|expr abc : 'a\\(.\\)c'|expr length hello|expr substr hello 2 3|expr index hello lo|expr 0|expr ''|expr 1 / 0|expr a + 1|expr '(' 1 + 2 ')' '*' 3|expr 5 '|' 0|expr 0 '|' 0|expr 1 '&' 2|expr 0 '&' 2|expr|expr 1 +|expr match abc 'b'|expr + length|expr 9999999999999999999 + 1|expr abc : 'x\\(.\\)'|expr -5 % 3`
/** Splits like a shell: quotes keep things together, and "<name" at the end is standard input. */
function words(line) {
  const out = []; let w = null, q = ''
  for (const c of line) {
    if (q) { if (c === q) q = ''; else w += c }
    else if (c === "'" || c === '"') { q = c; w ??= '' }
    else if (c === ' ') { if (w !== null) out.push(w); w = null }
    else w = (w ?? '') + c
  }
  if (w !== null) out.push(w)
  return out
}
/** A | inside quotes belongs to the command. */
function commands(line) { const out = []; let s = '', q = ''; for (const c of line) { if (q) { if (c === q) q = '' } else if (c === "'" || c === '"') q = c; if (c === '|' && !q) { out.push(s); s = '' } else s += c } return [...out, s] }
export function run(command, dir, argv, stdin) {
  for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true })
  for (const f in files) writeFileSync(join(dir, f), files[f])
  const r = spawnSync(command[0], [...command.slice(1), ...argv], { cwd: dir, input: stdin ? files[stdin] : '', timeout: 10_000, env: { ...process.env, LC_ALL: 'C', LANG: 'C', POSIXLY_CORRECT: undefined }, windowsHide: true })
  const made = {}
  for (const f of readdirSync(dir).sort()) if (!(f in files)) try { made[f] = readFileSync(join(dir, f)).toString('latin1') } catch { made[f] = null }
  return { out: (r.stdout ?? Buffer.alloc(0)).toString('latin1'), code: r.status, complains: !!r.stderr?.length, made }
}
if (process.argv[1].endsWith('cases.mjs')) {
  const dir = mkdtempSync(join(tmpdir(), 'unix-')), hidden = {}
  let n = 0, bad = 0
  for (const line of list.trim().split('\n')) for (const c of commands(line)) {
    const w = words(c), [tool, ...argv] = w, stdin = argv.at(-1)?.startsWith('<') && /<\w+$/.test(c) ? argv.pop().slice(1) : ''
    const r = run([`/usr/bin/${tool}`], dir, argv, stdin)
    if (r.code === null) throw new Error(`${c} did not end`)
    ;(hidden[tool] ??= []).push({ argv, stdin, ...r }); n++; if (r.code) { bad++; console.log(c, '=>', r.code) }
  }
  rmSync(dir, { recursive: true })
  writeFileSync(new URL('hidden.json', import.meta.url), JSON.stringify(hidden, null, 1))
  console.log(n, 'commands,', bad, 'end with an error')
}
