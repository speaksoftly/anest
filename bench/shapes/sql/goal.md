Write a small SQL database that lives in memory, in plain JavaScript.

`src/db.js` exports `class Database`. `new Database()` is empty. `db.exec(sql)` runs one or more statements separated by `;` and returns the rows of the last statement as an array of arrays, `[]` when it gives no rows. NULL is `null`, integers and reals are numbers, text is a string. A statement that is wrong throws an `Error` and changes nothing.

It must give the same results as SQLite 3 for all of this:

- CREATE TABLE (IF NOT EXISTS, column types with SQLite's affinity rules, PRIMARY KEY, INTEGER PRIMARY KEY as rowid, UNIQUE, NOT NULL, DEFAULT, CHECK, REFERENCES is read and ignored), CREATE TABLE AS SELECT, DROP TABLE, ALTER TABLE ADD COLUMN and RENAME TO, CREATE VIEW, CREATE INDEX (UNIQUE counts).
- INSERT with several rows, from SELECT, DEFAULT VALUES, OR IGNORE, OR REPLACE, ON CONFLICT DO NOTHING and DO UPDATE with excluded, RETURNING. UPDATE, also with FROM. DELETE. BEGIN, COMMIT, ROLLBACK, SAVEPOINT, RELEASE, ROLLBACK TO.
- SELECT with DISTINCT, WHERE, GROUP BY, HAVING, ORDER BY (expressions, aliases, column numbers, ASC, DESC, NULLS FIRST and LAST, COLLATE NOCASE), LIMIT and OFFSET. INNER, LEFT, RIGHT, FULL, CROSS and NATURAL JOIN, USING and ON. Subqueries in FROM, scalar, IN, EXISTS, correlated. UNION, UNION ALL, INTERSECT, EXCEPT. VALUES. WITH, also RECURSIVE.
- Expressions: SQLite's type comparison and affinity, three-valued logic, integer division, 64-bit overflow to real, || , LIKE with ESCAPE, GLOB, BETWEEN, IN, IS, IS NOT, IS DISTINCT FROM, CASE, CAST, bit operators, blob literals only inside hex(), typeof() and length(), row values such as (a, b) = (1, 2) and (a, b) IN (SELECT ...).
- Functions: abs, round, length, lower, upper, substr, trim, ltrim, rtrim, replace, instr, coalesce, ifnull, nullif, iif, typeof, hex, char, unicode, quote, printf (also as format), min and max with several arguments, sign. Aggregates: count, sum, total, avg, min, max, group_concat with separator and ORDER BY, DISTINCT and FILTER in all of them.
- Window functions: row_number, rank, dense_rank, percent_rank, cume_dist, ntile, lag, lead, first_value, last_value, nth_value and all aggregates, with PARTITION BY, ORDER BY, ROWS, RANGE and GROUPS frames, and named windows.

ES modules, Node 22, no dependencies. Do not use a real SQLite anywhere, not `node:sqlite`, not a `sqlite3` command, not to compare either. You are judged by a large hidden set of queries over everything above, compared with what real SQLite answers, so care about the details of its behaviour. Speed does not matter, but no query on small tables may take longer than a second.
