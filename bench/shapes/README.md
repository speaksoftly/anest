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

## Result, 26 December 2026

All 48 runs of the comparison and the six of `briefed` are valid. Averages of three; `node bench/shapes/judge.mjs` applies the rules to [the data](../results/shapes-claude-sonnet.jsonl).

| | `single` | `helpers` | `map` | `divide` |
|---|---|---|---|---|
| `python` | 99.7%, 848 s, $2.33 | 99.9%, 1086 s, $8.63 | 99.7%, 683 s, $6.09 | **99.6%, 372 s, $3.58** |
| `unix` | 99.8%, 1219 s, $3.00 | 99.9%, 1147 s, $9.62 | 97.3%, 937 s, $7.05 | **99.8%, 506 s, $4.38** |
| `power` | 94.0%, 490 s, $1.54 | 88.5%, 423 s, $2.97 | 63.5%, 602 s, $2.36 | **89.8%, 488 s, $1.43** |
| `legacy` | 86.5%, 800 s, $2.65 | 80.1%, 613 s, $3.68 | 72.5%, 846 s, $3.11 | **85.8%, 684 s, $2.21** |

By the rules `divide` wins on all four tasks, so it is the answer. What that does and does not say:

- Where much is to be written it divided into five every time, and got the same quality as one agent in 42 to 44% of the time, for about one and a half times the money. It was also faster and cheaper than the goal map and helpers.
- Where the rules had to be found out first it never divided. There it is one agent, so its small lead in cost there is chance and not a merit. On `power` one agent alone even had the higher average, by 4 points, which three runs can't tell from chance.
- **It is faster, not better.** Nothing here shows better quality than one agent, and where much is to be written one agent stays the cheapest.
- A plan made before anybody knew the rules went badly even when it had a single piece. The map swung from 0 to 100% on `power`. Twice an agent stopped to ask about a check it thought wrong, nobody answered, and its work was left out.
- On `power` most of the differences come from one small rule about capital letters, 48 of the 560 bills. Without them, which we only looked at after seeing the results, `single` gets 99.7%, `divide` 98.2%, `helpers` 96.7% and `map` 66.3%.
- **Remembering saves time and money, not mistakes.** New agents with a written task (`briefed`) did as well as copies. They took 483 s and $4.96 instead of 372 s and $3.58 on `python`, and 614 s and $5.43 instead of 506 s and $4.38 on `unix`.
- `python` and `unix` are nearly solved by every way, so they compare speed and cost and say little about quality.
- Agents were not told to stay away from published source code. `helpers` read a lot of Python's and some of GNU's, `divide` and `map` a few files, `single` none. Nobody ran the forbidden programs, as far as a search of every command shows.
- One model, one computer with Windows, at most five copies. It says nothing about thousands of agents.

### The product itself

`anest start` with `claude@sonnet:5`, once on two of the tasks, scored in the same way. It finished both without errors or questions.

- `unix`: 426 of 427, 607 s, about $4.90. It divided into five, every copy went on from the first agent's session, and everything passed the first time.
- `power`: 478 of 560, 517 s, about $2.10. It did not divide. That is below the three runs of `divide` above (492 to 512); 48 of the 82 mistakes are the rule about capital letters. One run can't tell whether the product does worse there.

## Next: eight and more agents around a board

`node bench/shapes.ts <claude model> <results.jsonl> [runs] board big [minutes] [agents]`

At most five copies took part so far, and `divide` gave the same quality sooner, not better work. [OpenTeam](https://arxiv.org/abs/2612.31619) reports that teams of small models without a leader get further than one agent when the work is too much for one. This tries it with Claude Code.

- `board`: a new way. Equal agents, each in its own clone, share one main branch, a board of tasks and what they found out. Nobody plans or leads. Taking a task is one step in a database, so two never get the same one, and it becomes free when its agent stops. Only work that passes the tests together with the newest main gets there, unless an agent says the fault is somebody else's. The board says who is changing the same files. After two or three tasks an agent stops and a new one takes its place, which knows only main and the board.
- `relay`: one agent at a time, without a board. When it stops a new one goes on, until the time is over or one finds nothing left. This is what `board` is compared with.
- `big`: a new task, `unix`, `python` and `sql` in one project. Each counts a third. It should be too much for one agent in the time given.
- What there is gets saved every five minutes and scored afterwards, so ways can be compared at the same moment.

With `simulate`, 8 and 32 agents did all 24 and 96 tasks, none twice and none lost. That tests the board, not a model.

### First try-out, 28 December 2026

One run each with `claude@haiku` on Windows, 30 minutes at most. **It proves nothing**; it was used to find faults.

| | after 25 minutes | at the end | seconds | cost |
|---|---|---|---|---|
| `board`, 8 agents | 81.8 | 93.3 | 1811, out of time | about $9 |
| `single` | 80.1 | 80.5 | 1597, stopped by itself | $1.31 |

- The lead came at the end, after the single agent had declared itself finished. So the fair comparison is `board` with one agent, where a new one goes on until the time is over or nothing is left. The second try-out used `board` with one agent for that, which was no good either: see below.
- Five or more parts were done twice, because the same gap got different titles. A new title now shows similar tasks first.
- 41 merge conflicts for 51 shares, most in lists of parts that everybody changed. Parts must now be found by their file.
- The first agent put only 6 tasks on the board, and the database was hardly begun after 15 minutes. It must now cover the whole goal with at least twice as many tasks as agents.
- One agent downloaded the source of GNU coreutils and ported it. The goal of `big` now forbids looking anything up.
- What stopped agents had cost was missing. It is now estimated, and the notes say so.

### Second try-out, the same day

| | after 25 minutes | at the end | seconds | cost |
|---|---|---|---|---|
| `board`, 8 agents | 93.7 | 94.1 | 1809, out of time | $6.90 |
| `board`, 1 agent | 15.2 | 15.8 | 1804, out of time | $0.58 |

- Conflicts fell from 41 to 3, parts done twice from about eight to four.
- **A board is bad for one agent.** It wrote small steps, stopped after a task or two, and every new one had to read everything again. `single` got 80.5. So this says nothing for eight agents, and `relay` takes its place.
- Work that was shared but not marked as done was done again. Sharing now marks it.
- One agent came in while the first was still adding tasks, and added the rest a second time. The plan now appears all at once, and only once.
- One agent took a task it did not work on for ten minutes, and the database waited for it. Everybody now has one task at a time.

### Third try-out, the same day

| | after 25 minutes | at the end | seconds | cost |
|---|---|---|---|---|
| `board`, 8 agents | 93.8 | 93.9 | 1801, out of time | $7.41 |
| `relay` | 56.9 | 56.9 | 1800, out of time | about $1.65 |

- Two conflicts, two parts done twice.
- `relay` never got to a second agent, so this was one agent once more. It left the database to the end and got nothing for it. The same thing got 80.5 before: **one run of a single agent says very little.**
- The database only worked after 24 minutes, though its parts were ready long before, because the way through them was missing. The first agent must now make every program work from end to end for one simple case.
- An agent that found a gap could not put it on the board while it had a task, and wrote it on the side. Now the gap goes on the board and somebody free takes it.

### Fourth try-out, the same day

| | after 25 minutes | at the end | seconds | cost |
|---|---|---|---|---|
| `board`, 32 agents | 76.5 | 88.0 | 1821, out of time | $25.25 |
| `divide`, 8 copies | 4.0 | 75.9 | 1801, out of time | $8.40 |

- 32 agents did worse than 8, partly because of a fault of the experiment: after five minutes the others were let in without a plan, and 31 agents each laid the ground. Now they wait for the plan.
- Every share ran all tests, and the computer was full. Now it runs those that reach a changed file, and all of them every three minutes.
- One agent kept a task for 13 minutes and delivered nothing. After ten minutes without a share a task is free again.
- `divide` cut the database into three parts that needed each other. One never got through, and seven copies had nothing to do for the last ten minutes. It is measured as it is in Anest 0.2; nothing was changed in it.

### Rules, fixed on 28 December 2026 before the first run that counts

- One more run of `board` with 32 agents checks the changes above. It doesn't count, whatever it says. Only a fault of the experiment may still be mended after it, and that is written here.
- `claude@haiku`, task `big`, 30 minutes, three runs each of `relay`, `divide` with 8, `board` with 8 and `board` with 32, in turns. Runs stopped by a usage limit or a computer without memory are done again. All results are published.
- What counts is the average score when the time is over. A way is better if its average is at least 3 points higher and the difference is more than twice its standard error. Otherwise the two are equal.
- `board` goes into Anest for large work only if with 8 agents it is better than both `relay` and `divide`. If it is only equal to one of them, the cheaper of the two stays.
- 32 agents are recommended only if they are better than 8. Otherwise that is said just as plainly.
- One small model, one task, one time limit, one computer. Three runs can only show large differences.
- `node bench/shapes/judge-teams.mjs <results.jsonl>` applies these rules.

**A fault found during the runs that count.** In the second run of `board` with 32 agents the first agent put a task for itself on the board before it gave its plan. The board then refused the plan, because it was not empty, and the experiment let nobody else in without one. One agent at a time worked for 30 minutes, and the score was 15.3. This was mended after the score was known: a plan is taken once, whatever is on the board, and the others also come in when there are as many open tasks as agents. The run doesn't count and is done again, but it stays in the results, and the outcome is also given with it. Runs before the fault was mended in which the plan was taken stay valid, because nothing else was changed.

### Result, 29 December 2026

Three runs of each way count, one more is void. `node bench/shapes/judge-teams.mjs` applies the rules to [the data](../results/teams-claude-haiku.jsonl).

| | average | the three runs | seconds | cost |
|---|---|---|---|---|
| `relay` | 65.6 | 57.3, 81.7, 58.0 | out of time | $1.54 |
| **`divide`, 8 copies** | **89.8** | 90.3, 89.6, 89.4 | 1285, finished | $6.28 |
| `board`, 8 agents | 92.5 | 92.6, 92.7, 92.1 | out of time | $8.64 |
| `board`, 32 agents | 93.7 | 93.9, 93.1, 94.0 | out of time | $17.36 |

**By the rules the board stays out of Anest, and `divide` stays.** With 8 agents the board was 2.7 points better than `divide`, in all three runs, but the line fixed beforehand was 3 points. So they count as equal, and the cheaper one stays. `divide` was also done sooner. 32 agents are not better than 8 and cost twice as much. The outcome is the same when the void run counts and its repetition doesn't.

- **On work too big for one agent in the time, both ways with several agents got much further than one**, for four to six times the money. `relay` left the database to the end in two of three runs and got nothing for it. With more time it would have got further; this says what fits into 30 minutes.
- In the first half the board was ahead of one agent, 59.5 and 67.1 points after 15 minutes against 27.0. The low scores of `divide` on the way mean nothing, because this experiment puts its parts together only at the end.
- `divide` had one or two parts turned back in every run, always of the database, whose parts need each other. All got through in the end.
- With 32 agents the computer was often full, partly with a virus scanner. A bigger computer may give another result.
- `relay` handed over in only one of three runs, so it is mostly one agent alone.
- Requests with more than 100,000 tokens cost five times as much with this model, [by its price list](https://platform.claude.com/docs/en/about-claude/pricing). Short sessions were cheaper for that reason. It is not so with every model.
- The costs of `relay` were worked out from its session records afterwards, because stopped agents don't report any. For the other ways the part of stopped agents is an estimate.
- A search of all session records found nobody who looked up or ran the originals. The records were not read line by line.
- One small model, one task, one time limit, one computer. It says nothing about thousands of agents.
