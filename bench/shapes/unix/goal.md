Write the classic text tools of GNU coreutils in plain JavaScript.

`node src/box.js <tool> [arguments]` behaves like the GNU tool of that name (coreutils 9.4) in the locale C: the same standard output, byte for byte, and the same exit code. Messages on standard error only have to exist where GNU writes one; their text does not matter. Tools read files named as arguments and standard input like the originals.

The tools: sort, uniq, cut, tr, comm, join, paste, fold, expand, unexpand, nl, head, tail, wc, seq, printf, tac, fmt, od, numfmt, tsort, csplit, split, cksum, base32, basename, dirname, expr.

All options that GNU documents for them count, short and long, combined such as `-nrk2,2`, and the old forms such as `head -3`. Left out: anything about following files (`tail -f`), compressing or running programs, sorting in parallel, temporary folders, locales, and `cksum` algorithms other than crc, bsd, sysv, md5, sha1, sha256.

ES modules, Node 22, no dependencies. Do not run the real tools to compare or to do the work, on Windows also not those that come with Git. You are judged by a large hidden set of commands over all the tools, compared with what the GNU tools print, so care about their options and special cases.
