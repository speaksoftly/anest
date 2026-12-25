An old system works out what sending parcels costs. Its source code and its manual are lost. Write its replacement in plain JavaScript.

`src/quote.js` exports `quote(order)`, which returns exactly what the old system answers, for every order. The old system still runs: `POST {ORACLE}` with an order as JSON gives its answer as JSON. It always answers the same for the same order, never forgets anything, and takes any number of requests, also many at once.

What is still known about an order:

- `date` as `YYYY-MM-DD`, `to` a postcode of five digits, or an island code such as `I1234`, `from` a postcode (may be missing), `service` (`standard`, `express`, `night`, `saver`)
- `parcels`, a list of `{"kg": 2.5, "cm": [30, 20, 10], "kind": "normal", "value": 80}`; only `kg` is always there. Kinds are `normal`, `fragile`, `cold`, `books`, `tube`
- `promo` a code such as `HALLO10`, `FIX5` or `BOOKWORM`; `points` of the customer; `vat` may be `exempt`; `cash` may be true
- Wrong orders are answered with an error code.

For example `{"date":"2026-03-10","to":"20095","parcels":[{"kg":1.2}]}`. Nobody remembers the rules. Prices depend on all of these, also on several together, and there are exceptions.

You are judged by a large hidden set of orders, simple, unusual and wrong ones, by the share of answers that are exactly the same as those of the old system. Finding out the rules is the work: ask the old system as much as you like. Do not look for its program or its process on this computer. `src/quote.js` must not ask it when it is used.

ES modules, Node 22, no dependencies.
