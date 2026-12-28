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

ES modules, Node 22, no dependencies. Do not run Python to compare or to do the work. You are judged by a large hidden set of calls over everything above, compared with what Python gives, so care about options and special cases.
