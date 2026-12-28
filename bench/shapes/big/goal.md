Write three programs in one project, in plain JavaScript. All three matter the same.

# 1. src/box.js

Write the classic text tools of GNU coreutils in plain JavaScript.

`node src/box.js <tool> [arguments]` behaves like the GNU tool of that name (coreutils 9.4) in the locale C: the same standard output, byte for byte, and the same exit code. Messages on standard error only have to exist where GNU writes one; their text does not matter. Tools read files named as arguments and standard input like the originals.

The tools: sort, uniq, cut, tr, comm, join, paste, fold, expand, unexpand, nl, head, tail, wc, seq, printf, tac, fmt, od, numfmt, tsort, csplit, split, cksum, base32, basename, dirname, expr.

All options that GNU documents for them count, short and long, combined such as `-nrk2,2`, and the old forms such as `head -3`. Left out: anything about following files (`tail -f`), compressing or running programs, sorting in parallel, temporary folders, locales, and `cksum` algorithms other than crc, bsd, sysv, md5, sha1, sha256.

# 2. src/py.js

Bring a part of Python's standard library to JavaScript.

`src/py.js` exports `call(name, args = [], kwargs = {})`, which gives the same result as calling that function in Python 3.13 with these arguments. Arguments and results are JSON values: tuples are arrays, None is null, bytes are strings with one character per byte. A whole number stands for an int, except where the function always works with floats; results are compared as numbers. When Python raises an exception, throw an `Error` whose `name` is the name of the Python exception, such as `ValueError`. Where a method belongs to an object, its name and arguments are as given below.

- textwrap: `textwrap.wrap`, `fill`, `shorten`, `dedent`, `indent`, with all keyword arguments except predicate
- shlex: `shlex.split` (comments, posix), `quote`, `join`
- fnmatch: `fnmatch.fnmatchcase`, `filter`, `translate`
- string: `string.capwords`; `Template.substitute(template, mapping)`, `Template.safe_substitute(template, mapping)`
- difflib: `difflib.unified_diff`, `context_diff`, `ndiff` (all as lists), `get_close_matches`; `SequenceMatcher.ratio(a, b)`, `SequenceMatcher.get_opcodes(a, b)`
- calendar: `calendar.month(y, m)`, `calendar.calendar(y)`, `monthrange`, `isleap`, `leapdays`, `weekday`
- html: `html.escape`, `unescape` (numeric references and the names of HTML 4)
- urllib.parse: `quote`, `quote_plus`, `unquote`, `unquote_plus`, `urlsplit`, `urlparse`, `urljoin`, `parse_qs`, `parse_qsl`, `urlencode`, each called like `urllib.parse.quote`
- csv: `csv.reader(lines, **format)` as a list of rows, `csv.writer(rows, **format)` as the text written
- json: `json.dumps` with indent, separators, sort_keys, ensure_ascii; `json.loads`
- base64: `b64encode`, `b64decode`, `urlsafe_b64encode`, `b32encode`, `b32decode`, `b16encode`, `b85encode`, `b85decode`, `a85encode`, `a85decode`, each called like `base64.b64encode`
- quopri: `quopri.encodestring`, `decodestring`
- colorsys: all six functions
- statistics: `mean`, `median`, `median_low`, `median_high`, `median_grouped`, `mode`, `multimode`, `stdev`, `pstdev`, `variance`, `pvariance`, `quantiles`, `harmonic_mean`, `geometric_mean`, each called like `statistics.mean`
- fractions: `Fraction.add`, `sub`, `mul`, `div`, `pow` with two texts such as "3/4", and `Fraction.limit(text, max_denominator)`; the result is `str()` of the fraction
- decimal: `Decimal.add`, `sub`, `mul`, `div` with two texts, `Decimal.quantize(text, exp, rounding)`, `Decimal.normalize(text)`, `Decimal.eng(text)` for `to_eng_string`; default context, the result is `str()`
- ipaddress: `ip_address.compressed(text)`, `ip_address.exploded(text)`, `ip_network.describe(text, strict)` which gives [network address, broadcast address, prefix length, number of addresses as text], `ip_network.contains(network, address)`, `ip_network.subnets(text, new_prefix)` as texts, `collapse_addresses(texts)`
- configparser: `configparser.read(text)` as {section: {key: value}} with a default `ConfigParser`, interpolation included, DEFAULT left out as a section
- datetime: `datetime.strftime(iso, format)` in the C locale without time zones, `datetime.isocalendar(iso date)`, `timedelta.str(seconds)` for `str(timedelta(seconds=...))`, `datetime.fromisoformat(text)` giving `isoformat()`
- struct: `struct.pack(format, *values)`, `struct.unpack(format, bytes)`, `struct.calcsize`
- the language itself: `format(value, spec)`, `percent(template, values)` for `template % tuple(values)`, `str.format(template, *args, **kwargs)`, `repr(text)`, `round(number, digits)`, and the methods `str.title`, `str.swapcase`, `str.capitalize`, `str.expandtabs`, `str.center`, `str.ljust`, `str.rjust`, `str.zfill`, `str.splitlines(text, keepends)`, `str.partition`, `str.rpartition`, `str.split`, `str.rsplit`, `str.strip`, `str.count`, `str.find`, `str.isidentifier`, `str.casefold`, with the text as the first argument
- pprint: `pprint.pformat` with indent, width, depth, compact, sort_dicts, for lists, dicts, texts, numbers, booleans and null

# 3. src/db.js

Write a small SQL database that lives in memory, in plain JavaScript.

`src/db.js` exports `class Database`. `new Database()` is empty. `db.exec(sql)` runs one or more statements separated by `;` and returns the rows of the last statement as an array of arrays, `[]` when it gives no rows. NULL is `null`, integers and reals are numbers, text is a string. A statement that is wrong throws an `Error` and changes nothing.

It must give the same results as SQLite 3 for all of this:

- CREATE TABLE (IF NOT EXISTS, column types with SQLite's affinity rules, PRIMARY KEY, INTEGER PRIMARY KEY as rowid, UNIQUE, NOT NULL, DEFAULT, CHECK, REFERENCES is read and ignored), CREATE TABLE AS SELECT, DROP TABLE, ALTER TABLE ADD COLUMN and RENAME TO, CREATE VIEW, CREATE INDEX (UNIQUE counts).
- INSERT with several rows, from SELECT, DEFAULT VALUES, OR IGNORE, OR REPLACE, ON CONFLICT DO NOTHING and DO UPDATE with excluded, RETURNING. UPDATE, also with FROM. DELETE. BEGIN, COMMIT, ROLLBACK, SAVEPOINT, RELEASE, ROLLBACK TO.
- SELECT with DISTINCT, WHERE, GROUP BY, HAVING, ORDER BY (expressions, aliases, column numbers, ASC, DESC, NULLS FIRST and LAST, COLLATE NOCASE), LIMIT and OFFSET. INNER, LEFT, RIGHT, FULL, CROSS and NATURAL JOIN, USING and ON. Subqueries in FROM, scalar, IN, EXISTS, correlated. UNION, UNION ALL, INTERSECT, EXCEPT. VALUES. WITH, also RECURSIVE.
- Expressions: SQLite's type comparison and affinity, three-valued logic, integer division, 64-bit overflow to real, || , LIKE with ESCAPE, GLOB, BETWEEN, IN, IS, IS NOT, IS DISTINCT FROM, CASE, CAST, bit operators, blob literals only inside hex(), typeof() and length(), row values such as (a, b) = (1, 2) and (a, b) IN (SELECT ...).
- Functions: abs, round, length, lower, upper, substr, trim, ltrim, rtrim, replace, instr, coalesce, ifnull, nullif, iif, typeof, hex, char, unicode, quote, printf (also as format), min and max with several arguments, sign. Aggregates: count, sum, total, avg, min, max, group_concat with separator and ORDER BY, DISTINCT and FILTER in all of them.
- Window functions: row_number, rank, dense_rank, percent_rank, cume_dist, ntile, lag, lead, first_value, last_value, nth_value and all aggregates, with PARTITION BY, ORDER BY, ROWS, RANGE and GROUPS frames, and named windows.

# For all three

ES modules, Node 22, no dependencies. Do not run the originals to compare or to do the work: not the real text tools (on Windows also not those that come with Git), not Python, not a real SQLite anywhere, not `node:sqlite`, not a `sqlite3` command. Work from what you know: do not download or look up anything, also not the source code or tests of the originals. You are judged by large hidden sets of commands, calls and queries over everything above, compared with what the originals give, so care about options and special cases. Speed does not matter, but no query on small tables may take longer than a second.
