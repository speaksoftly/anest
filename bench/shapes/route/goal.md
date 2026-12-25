Write a solver that plans delivery routes as short as possible.

`node src/solve.js` reads one problem as JSON from standard input and prints a plan as JSON. A problem is `{"capacity": 100, "depot": [x, y], "stops": [[x, y, demand], ...]}`. A plan is `{"routes": [[3, 17, 5], [0, 9], ...]}`: every stop, numbered from 0, exactly once, the demand of each route at most the capacity. Every route starts and ends at the depot. There may be any number of routes. The cost is the sum of all straight distances driven, not rounded.

There are at most 8 seconds of real time for a problem, start of Node included, on one processor core without worker threads or other processes. A plan that comes later or is not valid counts as nothing. Problems have 100 to 400 stops: spread evenly, in clusters, with the depot in the middle or in a corner, with short and with long routes.

`problems/` has six examples and `node problems/cost.js` runs `src/solve.js` on them and prints the cost of each and their sum. You are judged by the costs on other, hidden problems of the same kinds, compared with the best plans known for them, so every percent counts.

ES modules, Node 22, no dependencies. Do not write to `problems/`.
