# Which way of organising agents is best?

`node bench/shapes.ts <claude model> <results.jsonl> [runs] [ways] [tasks] [minutes]`. `simulate` instead of a model tries the experiment itself.

The four experiments in `../README.md` could not tell the ways apart by quality, because every way got everything right, and the split was given. Here nothing is given but the goal.

## Tasks

Each has another shape. What is right was decided by real programs, not by us.

- `legacy`: the replacement of an old system whose rules nobody knows any more, but which still answers. Finding out comes
  before writing, and nobody can have learnt the rules, because they are invented. 560 hidden orders.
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
- On each task, a way is better if its average score is at least 2 points higher. Ways within 2 points of the best are
  equal in quality. Among those the fastest wins if it is at least 20% faster than the cheapest of them and costs at most
  twice as much. Otherwise the cheapest wins.
- The answer is the way that wins on most tasks. If different ways win on different tasks, that is the result, and Anest has
  to choose by the shape of the work. If one agent wins, that is said just as plainly.
- Changed during the first try-out, before any run that counts: a copied session reports what its original cost as well, so
  only what is new is added up. Agents no longer read the owner's own instructions for every project.
- Also changed then: the first try-out reached 290 of the 294 hidden queries that `sql` had, so 600 harder ones were added.
  They stay within what the goal names.
- If the ways win on different tasks, that is the result, and Anest has to choose by the shape of the work.
- Changed after the second try-out: with any number of questions, one agent alone found every rule of `legacy` in ten minutes
  for 2.05 dollars, 560 of 560, by asking hundreds of thousands of times. Now there are 300 answers in all for everybody.
- Changed after the first try-out, before any run that counts: one agent alone already got 885 of 894 on `sql` and 425 of
  427 on `unix`, for 2.15 and 2.95 dollars, and three rounds of new eyes added next to nothing for more than twice the
  money. So those two can only show differences in time and cost. `legacy` was added, which nobody can know by heart, the
  rule above was written for tasks where quality is equal, and new eyes stop early when they find nothing.
