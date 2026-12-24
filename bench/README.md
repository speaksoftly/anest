# Comparing ways of working

`node bench/compare.ts <agent> [results.jsonl] [runs] [minutes]` gives the same work to one agent, to a manager with
three workers, and to three agents around the goal map. `simulate` tries the experiment without a model.

Fixed before the first real run:

- Three tasks (`tasks/`), four gaps each. Every gap has the same written behaviour and visible tests in all three ways.
- The same model, time limit and number of tries. The manager's own tokens count.
- The score is the share of hidden tests that pass on the result. They test only behaviour that is written down, the
  reference answers in `solution/` pass all of them, and they are never in an agent's folder.
- A run that hits a usage limit, or whose agents can't run at all, says nothing about the way of working. It is kept in
  the results, marked, and done again.
- One agent has a single piece of work, merged when all of it passes. If its time runs out, its unfinished files are
  scored. The share of finished runs is published next to the score.
- The goal map stays the default only if its hidden-test score is at least as good as both others, within 5 points,
  and it is faster than the better of them. Otherwise the design changes.
- All results are published, also when the goal map loses. Two runs per combination are few: a small difference means nothing.

Changed on 24 December 2026, before any run counted:

- One run per combination, nine in all, instead of two. The free model's allowance ran out after about three hours.
  With one run each, the result can point out problems but can't prove that one way is better.
- The first real run (calc, hierarchy) does not count. Its agents were started in the wrong folder, and OpenCode waited
  in silence at the usage limit. Both were faults in Anest, fixed before the next run.

No run has counted yet, because the free allowance is used up. Until there are results, nothing here shows that the goal
map is better than the other two ways.

These tasks are small. They say little about work with hundreds of gaps.
