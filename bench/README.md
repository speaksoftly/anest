# Comparing ways of working

The newest experiment, which decided how agents work now, is in [shapes](shapes/README.md). It also has the comparison with teams of 8 and 32 agents. The four here came before it.

`node bench/compare.ts <agent> [results.jsonl] [runs] [minutes] [tasks] [workers] [seconds]` gives the same work to one agent, to a manager with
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

- The model is Claude Code with `claude@sonnet` for all runs, managers included, instead of a free model whose allowance
  ran out after three hours. That makes the two runs per combination possible that were planned first, 18 in all.
- A run also doesn't count when agents pause to leave the last 10% of the plan to the owner.
- The first real run (calc, hierarchy) does not count. Its agents were started in the wrong folder, and OpenCode waited
  in silence at the usage limit. Both were faults in Anest, fixed before the next run.

## First result: small tasks, 24 December 2026

18 runs with `claude@sonnet` on Windows, all of them counted. Every run is in `results/small-claude-sonnet.jsonl`.

| | hidden tests | finished | seconds | tokens |
|---|---|---|---|---|
| one agent | 100% | 6/6 | 50 | 37,325 |
| manager and three workers | 100% | 6/6 | 65 | 132,564 |
| goal map, three agents | 100% | 6/6 | 63 | 109,240 |

**The goal map did not win.** By the rule above it had to be faster than the better of the other two. On work this small
one agent was faster and used about a third of the tokens. The map used about 18% fewer tokens than the manager, in all
six pairs, and was not clearly faster. All three got everything right, so these tasks say nothing about quality.

What changed because of it: planning now gives a small goal to a single agent, and only splits work into pieces that are
each worth an agent of their own.

## Second experiment: one large task

`node bench/compare.ts claude@sonnet large.jsonl 3 30 large 5`

Fixed before its first run:

- One task, `large/toolkit`: ten modules that don't need each other, and a command built on four of them. It is there to
  see if working side by side pays off when the work allows it, so it was **chosen to suit several agents**. It says
  nothing about work that is hard to split, and the split is given: planning is not measured.
- One agent, a manager with five workers, and five agents around the goal map. Three runs each, 30 minutes at most.
- 75 hidden tests, `claude@sonnet` for everything, and otherwise the rules of the first experiment.
- The same rule decides: hidden tests at least as good as both others, within 5 points, and faster than the better of
  them. Then the map stays the default for goals that are split. If one agent wins again, one agent becomes the default
  for goals like this too. Tokens are published next to the time, whatever they are.

### Result, 24 December 2026

9 runs on Windows, all of them counted. Every run is in `results/large-claude-sonnet.jsonl`.

| | hidden tests | finished | seconds (each run) | tokens |
|---|---|---|---|---|
| one agent | 100% | 3/3 | 216 (219, 194, 235) | 98,405 |
| manager and five workers | 100% | 3/3 | 133 (138, 126, 135) | 373,396 |
| goal map, five agents | 100% | 3/3 | 144 (139, 156, 137) | 350,823 |

**Several agents were faster than one, and the goal map did not beat the manager.** Five agents around the map took a
third less time than one agent, in every run, for about 3.6 times the tokens. The manager was as fast or a little faster
than the map in every pair; most of the difference comes from one run, and three runs are too few to call it. By the
rule the map had to be faster than the better of the other two. It was not. All results were right again, so there is
still nothing to say about quality.

What changed because of it: agents now take first what other work waits for, the longest chain before the rest. In this
experiment they took pieces in the order they were listed. Whether that helps has not been measured.

The pieces were alike in size and nobody failed or was cut off, so claiming, trying again and taking over never
mattered. The next experiment has to include them.

## Third experiment: uneven work, and an agent that disappears

```
node bench/compare.ts claude@sonnet uneven.jsonl 3 30 uneven 5
node bench/compare.ts claude@sonnet uneven-cut.jsonl 3 30 uneven 5 45
```

Why the map was slower the second time: in all three of its runs the longest piece, which the final command needs, was
taken up only after 35 to 40 seconds, because it stood late in the list. The managers gave it out first. Since then a
plan says roughly how big each piece is, and agents take the longest way to the end first. This experiment comes after
that change, so it has a **new task** that the change was not made for.

Fixed before its first run:

- One task, `uneven/sheet`: a spreadsheet in ten pieces, from a few lines to a large one, with a chain of three. The
  pieces and their sizes are given, and the manager sees the sizes too. The sizes are an estimate from the
  descriptions, made before any model did the work. 53 hidden tests.
- One agent, a manager with five workers, and five agents around the goal map, `claude@sonnet` for everything. Three
  runs each without trouble, and three in which one agent is cut off after 45 seconds: 18 runs, 30 minutes at most.
- With several agents, agent-2 is gone for good. The manager hears it at once and is asked who takes over, which is
  kinder than real life. On the map nobody is asked. One agent alone is cut off once and starts again with its
  unfinished files. What an agent used before it was cut off is not known, so those tokens are missing in all three.
- The map wins if its average time over all six runs is lower than that of both others, with hidden tests at least as
  good, within 5 points. Both halves are also published separately. If it does not win, Anest says nowhere that the map
  is a better way to share out work than a manager.

### Result, 24 December 2026

18 runs on Windows, all of them counted, in `results/uneven-claude-sonnet.jsonl` and `results/uneven-cut-claude-sonnet.jsonl`.

| | hidden tests | seconds, no trouble | seconds, one cut off | average of all six | tokens |
|---|---|---|---|---|---|
| one agent | 52 or 53 of 53 | 200, 219, 213 | 253, 217, 216 | 220 | 91,322 |
| manager and five workers | 53 of 53 | 161, 189, 322 | 165, 318, 166 | 220 | 339,517 |
| goal map, five agents | 53 of 53 | 265, 152, 160 | 276, 174, 255 | 214 | 310,235 |

**By the letter of the rule the map won, but this result shows no difference.** 6 seconds on average is far less than
the runs of one way differ among themselves. In the half where an agent was cut off, the map was the slowest.

Two things spoiled the experiment:

- In 5 of the 12 runs with several agents, one of them waited two minutes for a command that never ended, four times
  because the command waited for input that nobody could type. That happened with the map (3) and the manager (2), and
  cost more time than any difference between them.
- After 45 seconds agent-2 mostly had nothing to do, so cutting it off tested little. The manager never had to hand
  anything over. On the map two half-finished pieces were taken over, after about 1.5 and 12 seconds, with the files
  that were there.

What it did show: agents on the map now started the longest way first, in every run.

## Fourth experiment: the same again, without what spoiled the third

```
node bench/compare.ts claude@sonnet fourth.jsonl 3 30 uneven 5
node bench/compare.ts claude@sonnet fourth-cut.jsonl 3 30 uneven 5 20
```

What changed in Anest since the third, for all three ways alike: a Bash command that waits for input ends at once, and
agents are told where temporary files go. In the experiment itself, agent-2 is cut off after 20 seconds instead of 45,
because in all six earlier runs with several agents it was then still busy with a large piece that the longest chain
needs, and an agent that is gone no longer looks for work.

Fixed before its first run:

- Everything else as in the third: the task, the sizes, the model, the number of agents, 18 runs, the way of scoring.
- The task is no longer new to us. Nothing in how pieces are shared out was changed after seeing its results.
- The map wins only if, over all six runs, its average time **and** its median are lower than those of both others, by
  at least 10%, with hidden tests as good, within 5 points. A smaller lead is called no difference. This is stricter
  than before, because the third result met the old rule without meaning anything.
- The third result stays published. The two are not added together.
- This is the last experiment on this question before the first release. Whatever it says goes into the description.

### Result, 24 December 2026

18 runs on Windows, all of them counted, all with 53 of 53 hidden tests, in `results/fourth-claude-sonnet.jsonl` and
`results/fourth-cut-claude-sonnet.jsonl`.

| | seconds, no trouble | seconds, one cut off | average | median | tokens |
|---|---|---|---|---|---|
| one agent | 250, 299, 224 | 299, 241, 326 | 273 | 275 | 119,375 |
| manager and five workers | 213, 163, 221 | 200, 230, 204 | 205 | 209 | 360,992 |
| goal map, five agents | 175, 160, 170 | 169, 195, 224 | **182** | **173** | 346,961 |

**The goal map won by the rule: clearly against one agent, narrowly against the manager.** It took 33% less time than one
agent, for 2.9 times the tokens. Against the manager it was 11% faster on average and 17% by the median, with a line of
10%. In the half with an agent cut off, the lead over the manager was 7%.

How far this goes:

- One task, one model, six runs each. The runs of map and manager overlap (160 to 224 and 163 to 230 seconds), and the
  second experiment, on another task, went slightly the other way, before the order of claiming was changed.
- Part of the lead has a reason: nobody waits for a manager's answer, and a piece somebody left is taken up again in 1
  to 4 seconds instead of 7 to 17. Part of it has no reason we know of, such as the last piece being done faster.
- The cut-off agents had not written any files yet, so taking over half-finished work was not tested here.
- The same way of working varies between rounds: one agent took 220 seconds on average in the third and 273 in the fourth.

So: work with several large pieces that don't wait for each other finishes sooner with several agents, and costs about
three times the tokens. Small work is best left to one agent. Nothing here says the map gives better results.
