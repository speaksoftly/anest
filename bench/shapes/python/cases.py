# Calls by module. What Python gives is kept in hidden.json: python3.13 cases.py
import json, sys, os, textwrap, shlex, fnmatch, string, difflib, calendar, html, urllib.parse, csv, io, base64, quopri, colorsys, statistics, ipaddress, configparser, struct, pprint
from fractions import Fraction
from decimal import Decimal
from datetime import datetime, date, timedelta
B = lambda s: s.encode('latin1')
L = lambda b: b.decode('latin1')
def csvw(rows, **k):
    f = io.StringIO(newline=''); csv.writer(f, **k).writerows(rows); return f.getvalue()
def conf(t):
    c = configparser.ConfigParser(); c.read_string(t); return {s: dict(c[s]) for s in c.sections()}
def net(t, strict=True):
    n = ipaddress.ip_network(t, strict); return [str(n.network_address), str(n.broadcast_address), n.prefixlen, str(n.num_addresses)]
F = {'Template.substitute': lambda t, m: string.Template(t).substitute(m), 'Template.safe_substitute': lambda t, m: string.Template(t).safe_substitute(m), 'string.capwords': string.capwords,
 'SequenceMatcher.ratio': lambda a, b: difflib.SequenceMatcher(None, a, b).ratio(), 'SequenceMatcher.get_opcodes': lambda a, b: difflib.SequenceMatcher(None, a, b).get_opcodes(),
 'csv.reader': lambda l, **k: list(csv.reader(l, **k)), 'csv.writer': csvw, 'configparser.read': conf, 'pprint.pformat': pprint.pformat,
 'Fraction.limit': lambda a, n: str(Fraction(a).limit_denominator(n)), 'Decimal.quantize': lambda a, e, r='ROUND_HALF_EVEN': str(Decimal(a).quantize(Decimal(e), rounding=r)), 'Decimal.normalize': lambda a: str(Decimal(a).normalize()), 'Decimal.eng': lambda a: Decimal(a).to_eng_string(),
 'ip_address.compressed': lambda t: ipaddress.ip_address(t).compressed, 'ip_address.exploded': lambda t: ipaddress.ip_address(t).exploded, 'ip_network.describe': net, 'ip_network.contains': lambda n, a: ipaddress.ip_address(a) in ipaddress.ip_network(n), 'ip_network.subnets': lambda t, p: [str(x) for x in ipaddress.ip_network(t).subnets(new_prefix=p)], 'collapse_addresses': lambda l: [str(x) for x in ipaddress.collapse_addresses(ipaddress.ip_network(x) for x in l)],
 'datetime.strftime': lambda t, f: datetime.fromisoformat(t).strftime(f), 'datetime.isocalendar': lambda t: list(date.fromisoformat(t).isocalendar()), 'timedelta.str': lambda s: str(timedelta(seconds=s)), 'datetime.fromisoformat': lambda t: datetime.fromisoformat(t).isoformat(),
 'struct.pack': lambda f, *v: L(struct.pack(f, *[B(x) if isinstance(x, str) else x for x in v])), 'struct.unpack': lambda f, b: [L(x) if isinstance(x, bytes) else x for x in struct.unpack(f, B(b))], 'struct.calcsize': struct.calcsize,
 'format': format, 'percent': lambda t, v: t % tuple(v), 'str.format': lambda t, *a, **k: t.format(*a, **k), 'repr': repr, 'round': round, 'quopri.encodestring': lambda s, **k: L(quopri.encodestring(B(s), **k)), 'quopri.decodestring': lambda s: L(quopri.decodestring(B(s)))}
for n, op in (('add', '__add__'), ('sub', '__sub__'), ('mul', '__mul__'), ('div', '__truediv__'), ('pow', '__pow__')):
    F['Fraction.' + n] = (lambda op: lambda a, b: str(getattr(Fraction(a), op)(Fraction(b))))(op)
    F['Decimal.' + n] = (lambda op: lambda a, b: str(getattr(Decimal(a), op)(Decimal(b))))(op)
for n in dir(base64):
    if n[:1] in 'abu' and n.endswith('code'): F['base64.' + n] = (lambda f: lambda s, **k: L(f(B(s), **k)))(getattr(base64, n))
MODS = {'textwrap': textwrap, 'shlex': shlex, 'fnmatch': fnmatch, 'difflib': difflib, 'calendar': calendar, 'html': html, 'colorsys': colorsys, 'statistics': statistics, 'json': json, 'urllib.parse': urllib.parse, 'str': str}
def fn(name):
    if name in F: return F[name]
    m, f = name.rsplit('.', 1); return getattr(MODS[m], f)
T = 'The quick  brown fox-jumps over the lazy dog, and extraordinarily-long words are\tbroken apart.  Then it ends.'
A = ['one\n', 'two\n', 'three\n', 'four\n', 'five\n', 'six\n', 'seven\n']; C = ['one\n', 'tow\n', 'three\n', 'five\n', 'six\n', 'sevens\n', 'eight\n']
N = {'name': 'x', 'list': list(range(12)), 'deep': {'a': {'b': {'c': [1, 2, {'d': None}]}}, 'text': 'some longer text that has to be broken over several lines somewhere'}, 'z': True, 'f': 1.5}
R = []
def c(name, *calls):
    for x in calls:
        k = {}
        if isinstance(x, tuple) and x and isinstance(x[-1], dict) and '**' in x[-1]: k = {a: b for a, b in x[-1].items() if a != '**'}; x = x[:-1]
        R.append((name, list(x) if isinstance(x, tuple) else [x], k))
K = lambda **k: {'**': 1, **k}
for f in ('wrap', 'fill'): c('textwrap.' + f, T, (T, 20), (T, 10, K(break_long_words=False)), (T, 12, K(break_on_hyphens=False)), (T, K(width=30, initial_indent='* ', subsequent_indent='  ')), (T, K(width=25, max_lines=2)), (T, K(width=25, max_lines=2, placeholder='~')), (T, K(width=15, drop_whitespace=False)), (T, K(width=30, fix_sentence_endings=True)), (T, K(width=18, expand_tabs=False, replace_whitespace=False)), '', '   ', ('a b', 0), (T, K(width=5, max_lines=1, placeholder=' [......]')), ('aaa---bbb--ccc well-known e-mail', 6))
c('textwrap.shorten', (T, 30), (T, K(width=20, placeholder='...')), ('short', 10), ('wordtoolong', 5), ('Hello  world!', 12), ('Hello  world!', 11))
c('textwrap.dedent', '  a\n    b\n  c\n', '\ta\n\tb', '  a\n \tb', '   \n  a\n', 'a\n  b', '    x\n\n    y\n  \n'); c('textwrap.indent', ('a\n\nb\n', '> '), ('a\n  \nb', '--'), ('', 'x'))
c('shlex.split', "a 'b c' d", 'a "b \\" c" d', "it\\'s ok", 'a # b', ('a # b c', K(comments=True)), ("a 'b' \"c\"", K(posix=False)), '"open', 'a\\', "''", "a''b \"\"", 'x="y z"', '"a\\nb" \'\\n\' \\n', '  ', ('"a\\"b" c', K(posix=False))); c('shlex.quote', 'abc', 'a b', "it's", '', 'a/b.c-d_e', 'x=$y', 'ü', '@%+=:,'); c('shlex.join', (['a', 'b c', "d'e"],), ([],))
c('fnmatch.fnmatchcase', ('abc', 'a*'), ('abc', 'A*'), ('a.b', '*.?'), ('b', '[!a]'), ('a', '[!a]'), ('-', '[a-]'), ('[', '[[]'), (']', '[]]'), ('c', '[a-c]'), ('[a', '[a'), ('a\nb', 'a*b'), ('', '*'), ('b', '[c-a]')); c('fnmatch.filter', (['a.py', 'b.txt', 'C.PY'], '*.py'), ([], '*')); c('fnmatch.translate', '*.txt', 'a?b', '[!a-c]x', '[', 'a**b', '[^a]', '[]-a]', 'a.b+c', '[a\\b]')
c('string.capwords', 'hello  world  again', ('a-b-c', '-'), ' lead trail ', "it's ME", 'ß x'); c('Template.substitute', ('$a and ${b}s $$5', {'a': 1, 'b': 'x'}), ('$a $c', {'a': 1}), ('$ x', {}), ('${a', {'a': 1}), ('$a.b $_x', {'a': 'q', '_x': None}), ('$A', {'a': 1})); c('Template.safe_substitute', ('$a $c ${d} $$ $', {'a': 1}), ('${a b}', {}), ('$1', {}))
for f in ('unified_diff', 'context_diff'): c('difflib.' + f, (A, C), (A, C, 'old', 'new'), (A, C, K(n=1)), (A, C, K(n=0)), (A, A), ([], A), (A, []), (['a', 'b'], ['a', 'c'], K(lineterm='')), (A, C, 'a', 'b', '2026-01-01', '2026-01-02'), (A * 3, A + C + A))
c('difflib.ndiff', (A, C), (['abcdef\n'], ['abcxef\n']), (['a\n', 'b\n'], ['b\n', 'c\n']), (['private\tint x\n'], ['public\tint xy\n']), ([], ['x\n']), (['hello world\n', 'same\n'], ['same\n', 'hallo welt\n'])); c('difflib.get_close_matches', ('appel', ['ape', 'apple', 'peach', 'puppy']), ('wheel', ['while', 'for', 'heel', 'whee'], 1), ('x', ['y']), ('abc', ['abcd', 'ab', 'abc'], 3, 0.8), ('abc', [], 0))
S = [('abcd', 'bcde'), ('', ''), ('private Thread', 'private volatile Thread'), ('abxcd', 'abcd'), ('qabxcd', 'abycdf'), ('aaaa', 'aa'), ('x' * 250 + 'abc', 'abc' + 'x' * 210), ('hello world', 'world hello')]
c('SequenceMatcher.ratio', *S); c('SequenceMatcher.get_opcodes', *S)
c('calendar.month', (2026, 2), (2024, 2), (1999, 12), (2026, 13), (2026, 3, 4), (2026, 3, 3, 2)); c('calendar.calendar', 2026, 2024, (2025, 3), (2025, 2, 1, 6, 4)); c('calendar.monthrange', (2026, 2), (2000, 2), (1900, 2), (2026, 0)); c('calendar.isleap', 1900, 2000, 2023); c('calendar.leapdays', (1900, 2000), (2000, 2001)); c('calendar.weekday', (2026, 12, 25), (1600, 2, 29), (2026, 2, 30))
c('html.escape', '<a href="x">\'&', ('"\'<', False), '&amp;'); c('html.unescape', '&lt;&gt;&amp;&quot;&#39;', '&eacute;&copy &nbsp;x', '&#x41;&#65;&#x110000;', '&#128;&#0;', '&notit; &not;', '&bogus; & &;', '&amp;lt;', '&#xD800;&#13;', '&euro;&alpha;&Alpha;', '&#x1F600')
P = 'urllib.parse.'
c(P + 'quote', 'a b/c?d=e&f', ('a/b', ''), 'é€😀', "~_.-!*'()", ('a b', '/ ')); c(P + 'quote_plus', 'a b/c+d', ('a b/c', '/'), 'ä ö'); c(P + 'unquote', 'a%20b+c', '%C3%A9%e2%82%ac', '%zz%4', '%FF', '%C3x'); c(P + 'unquote_plus', 'a+b%2Bc')
for f in ('urlsplit', 'urlparse'): c(P + f, 'http://u:p@Host:80/p;a/q;x?y=1#f', '//h/p', 'mailto:a@b', 'a/b?c', 'http://h?q#', 'HTTP://x', '', 'x:80', 'http://[::1]:5/', 'http://[::1/', '?a', 'path;p')
U = 'http://a/b/c/d;p?q'
c(P + 'urljoin', *[(U, r) for r in ('g', './g', 'g/', '/g', '//g', '?y', 'g?y', '#s', 'g#s', ';x', '', '.', './', '..', '../g', '../..', '../../g', '../../../g', '/./g', '/../g', 'g.', '..g', './g/.', 'g/../h', 'g;x=1/../y', 'http:g', 'mailto:x', 'g?y/../x')], ('', 'x'), ('http://a', 'b'), ('a/b', 'c'))
c(P + 'parse_qsl', 'a=1&b=2&a=3', 'a=&b', ('a=&b', K(keep_blank_values=True)), 'a=1;b=2', ('a=1;b=2', K(separator=';')), 'a=%20+x&%C3%A9=1', '', ('a&b=1', K(strict_parsing=True)), 'a=b=c&&d=1'); c(P + 'parse_qs', 'a=1&b=2&a=3', ('a=&a=1', K(keep_blank_values=True))); c(P + 'urlencode', ({'a': 1, 'b': 'x y', 'c': 'é&'},), ([['a', 1], ['a', 2]],), ({'a': [1, 2]},), ({'a': [1, 2], 'b': 'xy'}, True), ({'a': None, 'b': True},), ({'a/b': '/'}, K(safe='/')))
c('csv.reader', (['a,b,c', '1,"2,3",4'],), (['a,"b""c",d'],), (['a,"b\n', 'c",d'],), (["a;'b;c';d"], K(delimiter=';', quotechar="'")), (['a, b, "c d"'], K(skipinitialspace=True)), (['a, "b,c"'],), (['a,"b"c,d'],), ([''],), (['', 'x'],), (['a\\,b,c'], K(escapechar='\\')), (['"a""b"'], K(doublequote=False)), (['1,"2",3.5'], K(quoting=2)), (['"a","b'],), (['a,"b"c'], K(strict=True)), (['a,"b"'], K(quoting=3)), (['a,b,', ',,'],), (['a\tb'], K(delimiter='\t')), (['a'], K(delimiter='ab')))
c('csv.writer', ([['a', 'b c', 'd,e'], [1, 2.5, None]],), ([['a"b', "c'd", 'e\nf']],), ([[1, 'a', None]], K(quoting=1)), ([[1, 'a', 2.5]], K(quoting=2)), ([['a"b,c']], K(quoting=3)), ([['a"b,c']], K(quoting=3, escapechar='\\')), ([['a"b']], K(doublequote=False, escapechar='\\')), ([['']],), ([[None]],), ([[]],), ([['a', 'b']], K(lineterminator='\n', delimiter=';')), ([['a;b', "'x'"]], K(delimiter=';', quotechar="'")), ([[' a', 'b ', '']],), ([[True, False]],), ([['a\rb', '\\']],))
c('json.dumps', ({'b': [1, 2.0, 'x'], 'a': None},), ({'b': 1, 'a': [True, []]}, K(indent=2)), ({'b': 1, 'a': {}}, K(indent=2, sort_keys=True)), ([1, [2, {'c': 3}]], K(indent='\t')), ('é€😀\n\u2028"\\/\x7f',), ('é😀', K(ensure_ascii=False)), ([1, 2], K(separators=(',', ':'))), ({'a': [1]}, K(indent=0)), ([1, {'a': 2}], K(indent=1, separators=(',', '='))), ([1e16, 1e-7, 123456.789, 1e22, 0.1],), ([],), ('',)); c('json.loads', '{"a": [1, 2.5, null, true]}', '[1,]', '{"a":1,"a":2}', '"\\u00e9\\ud83d\\ude00"', '', ' 1 ', "{'a':1}", '"a\nb"', '[1] x', '01', '-0.5e2')
Y = ['', 'a', 'ab', 'abc', 'hello world', '\x00\x00\x00\x00', '\xff\xfe\xfd\xfc\xfb', 'zzzz~~~~    ']
for f in ('b64encode', 'urlsafe_b64encode', 'b32encode', 'b16encode', 'b85encode', 'a85encode'): c('base64.' + f, *Y)
c('base64.b64decode', 'aGVsbG8=', 'aGVsbG8', 'aGV sbG8=', 'a', '====', ('aGV$sbG8=', K(validate=True)), 'aGVs!bG8='); c('base64.b32decode', 'NBSWY3DP', 'nbswy3dp', ('nbswy3dp', K(casefold=True)), 'MFRGG===', 'MFRGG'); c('base64.b85decode', 'Xk~0{Zy', 'Xk~0{Zv', '~~~~~', 'a b'); c('base64.a85decode', '87cURDZ', 'z', ('<~87cUR~>', K(adobe=True)), '87c UR', 'yz!', '~'); c('base64.a85encode', ('hello world', K(adobe=True)), ('a' * 20, K(wrapcol=10)), ('    ', K(foldspaces=True)), ('ab', K(pad=True)))
c('quopri.encodestring', 'h\xe9llo=x\n', 'trail \nnext', 'a' * 80, ('a b\tc', K(quotetabs=True)), '.\n', ''); c('quopri.decodestring', 'h=E9llo=3Dx', 'soft=\nbreak', 'a=zz', 'trail  \nx', '=e9')
for f in ('rgb_to_hsv', 'rgb_to_hls', 'rgb_to_yiq', 'hsv_to_rgb', 'hls_to_rgb', 'yiq_to_rgb'): c('colorsys.' + f, (0.2, 0.4, 0.6), (1, 0, 0), (0.5, 0.5, 0.5), (0.9, 0.1, 0.7), (0, 0, 0))
D = [[1, 2, 3, 4], [3, 1, 2], [1.5, 2.5, 2.5, 10], [5], [], [2, 2, 3, 3, 4]]
for f in 'mean median median_low median_high median_grouped mode multimode stdev pstdev variance pvariance quantiles harmonic_mean geometric_mean'.split(): c('statistics.' + f, *[(d,) for d in D])
c('statistics.quantiles', ([1, 2, 3, 4, 5, 6, 7], K(n=3)), ([1, 5, 9, 20], K(n=5, method='inclusive')), ([1, 2], K(n=0))); c('statistics.harmonic_mean', ([40, 60], K(weights=[5, 30])), ([0, 1],), ([-1, 1],)); c('statistics.median_grouped', ([1, 3, 3, 5, 7], K(interval=2)))
for f in ('add', 'sub', 'mul', 'div'): c('Fraction.' + f, ('3/4', '1/4'), ('-2/6', '5'), ('0.125', '1e-2'), ('7/3', '0')); c('Decimal.' + f, ('0.1', '0.2'), ('1.10', '2.205'), ('1E+3', '7'), ('10', '3'), ('-0', '0'), ('1E-10', '1'), ('123456789012345678901234567890', '1.5'), ('Infinity', '1'), ('1', '-3E+2'))
c('Fraction.pow', ('2/3', '3'), ('2/3', '-2'), ('0', '-1')); c('Fraction.add', ('x', '1'), ('1/0', '1')); c('Fraction.limit', ('3.141592653589793', 100), ('3.141592653589793', 1000), ('0.3333', 10), ('-1.25', 3), ('1/2', 0))
c('Decimal.quantize', *[(v, '0.1', r) for v in ('2.25', '-2.25', '2.35', '2.21') for r in ('ROUND_HALF_EVEN', 'ROUND_HALF_UP', 'ROUND_DOWN', 'ROUND_CEILING', 'ROUND_FLOOR', 'ROUND_UP', 'ROUND_HALF_DOWN', 'ROUND_05UP')], ('123.456', '1'), ('123.456', '1E+1'), ('1e30', '0.01')); c('Decimal.normalize', '1.500', '100', '0.00', '-0.0', '1E+5', '1200.00'); c('Decimal.eng', '1E+4', '123E+5', '1E-7', '0E+2', '1.5E-10', '12345'); c('Decimal.add', ('x', '1'), ('NaN', '1'), ('Infinity', '-Infinity'))
I = ['192.168.0.1', '2001:db8::1', '2001:0db8:0000:0000:0001:0000:0000:0001', '::', '::ffff:1.2.3.4', '1:0:0:2:0:0:0:3', '256.1.1.1', '1.2.3', '01.2.3.4', '1::2::3', 'fe80::1%eth0', '12345::', '1:2:3:4:5:6:7:8']
c('ip_address.compressed', *I); c('ip_address.exploded', *I); c('ip_network.describe', '10.0.0.0/8', '192.168.1.5/24', ('192.168.1.5/24', False), '10.0.0.0/255.0.0.0', '10.0.0.0/0.255.255.255', '1.2.3.4', '::/0', '2001:db8::/33', '1.2.3.4/33', '1.2.3.0/31', '10.0.0.0/255.0.255.0'); c('ip_network.contains', ('10.0.0.0/8', '10.2.3.4'), ('10.0.0.0/8', '11.0.0.0'), ('10.0.0.0/8', '::1')); c('ip_network.subnets', ('10.0.0.0/24', 26), ('10.0.0.0/24', 23), ('2001:db8::/62', 64)); c('collapse_addresses', (['10.0.0.0/25', '10.0.0.128/25'],), (['10.0.0.0/24', '10.0.0.0/26', '10.0.2.0/24'],), (['10.0.0.0/24', '::/64'],), (['10.0.1.0/24', '10.0.0.0/24', '10.0.2.0/23'],))
c('configparser.read', '[a]\nx = 1\nY: two\n', '[a]\nx=1\n[b]\ny=%(x)s\nx=2', '[DEFAULT]\nd=9\n[a]\nz=%(d)s0', '[a]\nlong = one\n  two\n\n  three\nn = x', '[a]\n# c\n; d\nk = v ; not\n', 'x=1', '[a]\nx\n', '[a]\nx=1\nX=2', '[a]\nx=1\n[a]\ny=2', '[a]\nx=\ny = \n', '[a]\nx = %%5\n', '[a]\nx = 5%\n', '[a]\nx = %(no)s', '[a b]\nk k = v = w\n', '', '[a]\nx = %(y)s\ny = %(z)s\nz = 3')
W = '2026-03-07T04:05:09.000123'
c('datetime.strftime', *[(W, f) for f in ('%Y-%m-%d %H:%M:%S', '%a %A %b %B', '%d %j %U %W %w %u %V %G', '%I %p %y %f', '%c', '%x %X', '%%%Y%', '%D %T %R %F', '%e|%k|%l', '%h%n%t|', '%C', '%-d', '%z|%Z|')], ('2024-12-30', '%G-W%V-%u %U %W'), ('0999-01-01', '%y %j')); c('datetime.isocalendar', '2026-01-01', '2024-12-30', '2021-01-03', '2020-12-31', '2026-02-30'); c('timedelta.str', 0, 59, 3600, 86400, 90061, 172800, -1, -86401, 1.5, 0.000001, 1e15, -0.25, 86399.9999999); c('datetime.fromisoformat', '2026-01-02', '2026-01-02T03:04', '2026-01-02 03:04:05.6', '20260102T030405', '2026-W01-1', '2026-01-02T03:04:05+01:00', '2026-01-02T03:04:05Z', '2026-1-2', '2026-01-02T25:00', '2026-01-02T03:04:05.1234567', '2026-01-02T03', '2026W017')
c('struct.pack', ('>I', 258), ('<hH', -2, 65535), ('>bB', -1, 255), ('<q', -5), ('4s', 'ab'), ('2s', 'abc'), ('>?', True), ('<f', 1.5), ('>d', -0.1), ('<e', 0.333), ('>3h', 1, 2, 3), ('5p', 'ab'), ('<bxi', 1, 2), ('bi', 1, 2), ('B', 256), ('>H', 1.5), ('>I',), ('c', 'a'), ('=bq', 1, 2), ('z', 1), ('0s', ''), ('i0q', 1)); c('struct.unpack', ('>I', '\x00\x00\x01\x02'), ('<hh', '\xff\xff\x01\x00'), ('>f', '\x3f\xc0\x00\x00'), ('3sB', 'abc\x05'), ('<I', 'abc'), ('5p', '\x02ab\x00\x00'), ('>e', '\x35\x55'), ('?', '\x02'), ('<2Bx', 'abc')); c('struct.calcsize', 'bi', '<bi', 'bqb', '>2h3s', 'i0q', 'hhi', '10x', 'P', 'nN')
c('format', *[(1234567.891, s) for s in ('', ',', '.2f', ',.2f', '_.1f', 'e', '.3e', 'g', '.3g', '.10g', '+.0f', '015.2f', '>15.1f', '*^20.2f', '%', '.1%', 'n', '#.0f', 'E', '=+15.1f', '020,.2f')], *[(255, s) for s in ('', 'd', 'x', '#x', 'X', '#010b', 'o', 'c', ',', '08d', '+d', ' d', '<6d', '^7', '=+6', '_x', '.2f', 'e', 's', '.2d', '#_b')], *[(-42, s) for s in ('06', '=6', '<6', '(', 'x', '#b', '*>8,')], *[('hello', s) for s in ('', '10', '>10', '^10', '*^11', '.3', '010', 's', 'd', '=10', '<3', '-^8.2s')], *[(v, s) for v in (0.1, 1e-5, 1e16, 100.5, 1e22) for s in ('', 'g', '.17g', '.0f', '#g', '.1')], (True, ''), (True, 'd'), (True, '5'), (0.5, '.0f'), (1.5, '.0f'), (2.5, '.0f'), (0.000012345, '.3'), (12345678, 'g'), (3, 'g'))
c('percent', ('%d %s %r', [1, 'a', 'b']), ('%5.1f|%-8s|%08.3f', [3.14159, 'ab', -2.5]), ('%x %X %#x %o %#o', [255, 255, 255, 8, 8]), ('%c%c', [65, 'b']), ('%%%d%%', [5]), ('%s', []), ('%d', [1, 2]), ('%d', ['a']), ('%+d % d %05d', [1, 2, -3]), ('%e %G', [12345.678, 0.00001]), ('%.3s|%5s', ['abcdef', None]), ('%*d', [5, 3]), ('%.0f %.0f', [0.5, 1.5]), ('%q', [1]), ('%i', [3.9]), ('%', []), ('%s %s', [True, 1.0e20]), ('%a', ['é']))
c('str.format', ('{} {}', 1, 'a'), ('{1} {0} {1}', 'a', 'b'), ('{x:>5}|{y!r}', K(x=1, y='q')), ('{{}} {}', 1), ('{0[1]} {a[k]}', [5, 6], K(a={'k': 'v'})), ('{:{}}|{:{w}.{p}f}', 'a', 5, 2.5, K(w=8, p=2)), ('{} {1}', 1, 2), ('{', 1), ('}', 1), ('{}',), ('{x}', 1), ('{:,}', 1234567), ('{!s:^7}', 'ab'), ('{!x}', 1), ('{0!r:>6}', 'a'), ('{a.b}', K(a=1)), ('{:%}', 0.25), ('{!r}', [1, 'a', None, True, {'k': 1.5}]))
c('repr', 'abc', "it's", '"', '\'"', 'a\nb\t\\', '\x00\x7f\x80\xa0é', '😀', '\u200b\u2028', '', '\ud800'); c('round', (2.5, 0), (2.675, 2), (1234, -2), (1250, -2), (1350, -2), (0.15, 1), (-0.5, 0), (1e300, 2), (5, 3), (1.005, 2))
Z = ["hello wOrld it's 3rd", 'ßeta ǆ', 'ÀÉ x', '']
for f in ('title', 'swapcase', 'capitalize', 'casefold'): c('str.' + f, *Z)
c('str.expandtabs', 'a\tb', ('a\tb\n\tc', 4), ('ab\tc', 0), 'é\tx\r\ty'); c('str.center', ('ab', 5), ('abc', 6), ('ab', 7, '*'), ('a', 0), ('a', 5, 'xy')); c('str.ljust', ('ab', 5, '.')); c('str.rjust', ('ab', 5)); c('str.zfill', ('-5', 4), ('+', 3), ('abc', 5), ('', 2), ('--1', 5))
c('str.splitlines', 'a\nb\r\nc\rd', ('a\n\nb\n', True), '', 'a\x0bb\x0cc\x1cd\x85e\u2028f', '\n', ('a\r\n', True)); c('str.partition', ('a=b=c', '='), ('abc', '='), ('abc', '')); c('str.rpartition', ('a=b=c', '='), ('abc', '=')); c('str.split', ' a  b ', (' a  b ', ' '), ('a,b,c', ',', 1), ('a  b  c', None, 1), '', ('', ','), ('abc', ''), 'a\u00a0b\u3000c'); c('str.rsplit', ('a,b,c', ',', 1), ('a  b  c ', None, 1), ('abab', 'ab')); c('str.strip', '\u3000 a \n', ('xxaxbxx', 'x'), ('abcba', 'ab'), ('a', '')); c('str.count', ('aaaa', 'aa'), ('abc', ''), ('abcabc', 'a', 1), ('a😀b', '')); c('str.find', ('hello', 'l'), ('hello', 'z'), ('hello', '', 9), ('hello', 'l', -2), ('😀a', 'a')); c('str.isidentifier', 'abc', '1a', '_', '', 'é', 'class', 'a-b')
c('pprint.pformat', (N,), (N, K(width=40)), (N, K(depth=2)), (N, K(indent=4, width=30)), (N, K(compact=True, width=30)), (N, K(sort_dicts=False)), (list(range(40)),), (list(range(40)), K(compact=True)), ('word ' * 30,), (['word ' * 10, 'x'], K(width=30)), ({},), ([],), ({'b': 1, 'a': 2},), ([[1, 2], [3, [4, [5]]]], K(depth=2)), ('a\nb\nc' * 10, K(width=20)), ({'k' * 30: {'v' * 30: 'w' * 30}},), ([None, True, 1.0e10, "it's"], K(width=10)))
def whole(x): return x.is_integer() if isinstance(x, float) else any(map(whole, x.values() if isinstance(x, dict) else x)) if isinstance(x, (dict, list)) else False
def ints(x):  # Python's own whole floats and ints are the same number for JavaScript.
    if isinstance(x, bool) or x is None or isinstance(x, (str, int)): return x
    if isinstance(x, float): return x
    if isinstance(x, dict): return {str(k): ints(v) for k, v in x.items()}
    return [ints(v) for v in x]
out, seen = {}, set()
for name, a, k in R:
    key = json.dumps([name, a, k])
    if key in seen: continue
    seen.add(key)
    a, k = json.loads(json.dumps([a, k]))
    try:
        r = fn(name)(*a, **k)
        if not isinstance(r, (str, int, float, bool, dict, list, tuple, type(None))): r = list(r)
        res = {'result': ints(r)}
        # What JSON can't carry the same way in JavaScript says nothing.
        if 'NaN' in json.dumps(res) and not isinstance(r, str) or whole([a, k]) and name in ('format', 'percent', 'str.format', 'pprint.pformat', 'json.dumps', 'csv.writer'): continue
    except Exception as e: res = {'error': type(e).__name__}
    group = name if name in ('format', 'percent', 'repr', 'round') else name.split('.')[0]
    out.setdefault({'Template': 'string', 'SequenceMatcher': 'difflib', 'ip_address': 'ipaddress', 'ip_network': 'ipaddress', 'collapse_addresses': 'ipaddress', 'timedelta': 'datetime', 'percent': 'language', 'format': 'language', 'repr': 'language', 'round': 'language', 'str': 'language'}.get(group, group), []).append({'name': name, 'args': a, 'kwargs': k, **res})
json.dump(out, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hidden.json'), 'w'), separators=(',', ':'))
print(sum(map(len, out.values())), 'calls', {k: len(v) for k, v in out.items()})
print({e: sum(c.get('error') == e for v in out.values() for c in v) for e in sorted({c['error'] for v in out.values() for c in v if 'error' in c})})
