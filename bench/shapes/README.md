# Which way of organising agents is best?

`node bench/shapes.ts <claude model> <results.jsonl> [runs] [ways] [tasks] [minutes]`. `simulate` instead of a model tries the experiment itself.

The four experiments in `../README.md` could not tell the ways apart by quality, because every way got everything right, and the split was given. Here nothing is given but the goal, and nobody is expected to get everything right.

## Tasks

Each has another shape. What is right was decided by real programs, not by us.

- `sql`: a database that must answer like SQLite. One core that everything hangs on. 894 hidden queries, answered by SQLite 3.54: 294 written by hand and 600 put together at random.
- `unix`: 28 text tools like GNU coreutils. Many separate parts. 427 hidden commands, answered by coreutils 9.4.
- `route`: a solver for delivery routes. No right answer, only better ones. 10 hidden problems. Its score is the best cost anybody reached on a problem, divided by its own, averaged; a wrong or late plan counts 0.

Agents are told that the scoring is hidden and that they may not use the real programs. `score.mjs` gives the real programs full marks on `sql` and `unix`.

## Ways

- `single`: one agent.
- `eyes`: one agent, then three new ones, one after another, who have never seen the work and look for mistakes. It shows whether more agents help only because more work is done.
- `helpers`: one agent that leads up to five helpers of its own. What most tools do today.
- `map`: Anest 0.1. A planner splits the goal, five agents claim the pieces.
- `divide`: the new way. One agent begins, until what everything rests on is real. Then it divides: up to five copies go on side by side, and each remembers everything the first one read, decided and wrote. When different ideas compete, the copies race, the best is kept, and the next round starts from it, knowing what the others found. At the end, agents who know nothing of the work look for mistakes, each on another side of the goal.
- `briefed`: the same without the memory: the parts go to new agents with a written task. It is only run if `divide` does well, to see whether remembering is the reason.

## Rules, fixed before the first run that counts

- The same model for everything. 90 minutes at most, then what is there is scored. Runs stopped by a usage limit are done again.
- Published for every run: score, time, cost at list prices (which counts tokens read again at their real, lower price), number of turns.
- First one run of every way on every task. It only shows whether the experiment works and is hard enough. If the experiment itself has to change afterwards, those runs don't count, and this file says why.
- `divide` becomes the default of Anest only if its score, averaged over the three tasks, is at least 2 points above every other way, or if it is within 2 points of the best and takes at least 20% less time or costs at least 20% less than that one. Otherwise the way that wins by the same rule is the answer, also when that is one agent.
- Changed during the first try-out, before any run that counts: a copied session reports what its original cost as well, so
  only what is new is added up. Agents no longer read the owner's own instructions for every project.
- Also changed then: the first try-out reached 290 of the 294 hidden queries that `sql` had, so 600 harder ones were added.
  They stay within what the goal names.
- If the ways win on different tasks, that is the result, and Anest has to choose by the shape of the work.
