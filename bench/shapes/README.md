# Which way of organising agents is best?

`node bench/shapes.ts <claude model> <results.jsonl> [runs] [ways] [tasks] [minutes]`. `simulate` instead of a model tries the experiment itself.

The four experiments in `../README.md` could not tell the ways apart by quality, because every way got everything right, and the split was given. Here nothing is given but the goal.

## Tasks

What is right was decided by programs, not by us. Agents are told that the scoring is hidden and that they may not use those programs.

- `python`: 22 parts of Python's standard library, brought to JavaScript. Much to write, in parts that don't need each other. 1028 hidden calls, answered by Python 3.13. **New.**
- `power`: the replacement of an old system for electricity bills. Nobody knows its rules, and it answers only 300 more times, whoever asks. Finding out comes before writing. The rules are invented, so nobody can have learnt them. 560 hidden bills. **New.**
- `unix`: 28 text tools like GNU coreutils. The same kind of work as `python`. 427 hidden commands, answered by coreutils 9.4.
- `legacy`: an old system for parcel prices. The same kind of work as `power`. 560 hidden orders.
- `sql` (a database that answers like SQLite, 894 hidden queries) and `route` (a solver for delivery routes, scored against the best cost anybody reached) were only used in the try-outs.

## Ways

- `single`: one agent.
- `helpers`: one agent that leads up to five helpers of its own, with what Claude Code brings for it.
- `map`: Anest 0.1. A planner splits the goal before anybody has worked on it, five agents claim the pieces.
- `divide`: the new way. One agent begins and stays alone as long as it is still finding out. Only when there is much left to write, and it could say of every part exactly how it has to be, it divides: up to five copies go on side by side, and each remembers everything the first one read, decided and wrote. Often it never divides.
- `briefed`: the same, but the parts go to new agents with a written task. It shows whether remembering is what makes the difference.
- `eyes`: one agent, then three new ones, one after another, who look for mistakes. Only in the try-outs.

## Try-outs, 25 December 2026

One run each, `claude@sonnet` on Windows. They were used to find faults in the experiment and to shape the new way, so **they prove nothing**. What they changed:

- One agent alone did far better than expected: 885 of 894 on `sql`, 427 of 427 on `unix`, and every rule of `legacy` when it could ask without limit. Hence 300 answers only.
- New eyes at the end added nothing measurable in any run, and cost up to twice as much as the work itself. They are gone from `divide`.
- Copies that raced with different ideas on `route` ended within 0.2% of each other, while the same program measured twice differed by 0.3%. One agent that kept improving did as well for a seventh of the money. The race is gone.
- On `legacy` a split made before anybody knew the rules was the worst of all: 383 of 560, against 497 for one agent. `divide` decided by itself not to divide there, and to divide on `unix`.
- Two runs of what was really the same, one agent on `legacy`, got 497 and 525. Small differences on such tasks mean nothing.
- Helpers were once stopped by a time limit of Claude Code. That run doesn't count, and the limit is off now.
- A copied session reports what its original cost as well, so only what is new is added up.

## Rules, fixed before the first run that counts

- `claude@sonnet` for everything, three runs of every way on every task, 90 minutes at most, then what is there is scored. Runs stopped by a usage limit or a computer without memory are done again. All results are published.
- `python` and `power` count most, because the new way was not shaped on them. If they say something else than `unix` and `legacy`, they are right.
- On a task, a way is better if its average score is at least 2 points higher and the difference is more than twice its standard error. Otherwise the two are equal in quality.
- Among ways equal to the best, the fastest wins if it is at least 20% faster than the cheapest of them and costs at most twice as much. Otherwise the cheapest wins.
- The answer is the way that wins, or is equal to the winner in quality and within 20% of its time and cost, on all four tasks. If there is none, Anest has to choose by the shape of the work, and that is said. If one agent alone wins, that is said just as plainly.
- `briefed` runs three times on `python` and `unix`. Remembering makes the difference only if `divide` beats it by the same rules.
