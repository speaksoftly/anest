# Anest

![The Anest panel in Orca, with an example project](assets/panel.png)

**Change the model. Keep the memory.** Claude Code, Codex and OpenCode share one memory and work on your project together. Public beta.

- **Shared memory.** Agents from different vendors read and write the same facts, dead ends, decisions and handoffs, and can take over unfinished files. Another model carries on without the conversation, also when one plan runs out.
- **A swarm without a manager.** One agent begins alone. When much is left to write and every part is clear, it **divides** into copies that remember everything it learned, and they go on side by side.
- **Only what passes its check is merged.** What is wanted, what is still missing and how it is checked stay on a shared **goal map**. Agents work in isolation.

Agents of different vendors have taken over from each other on small tasks only, not on large ones yet: see [docs/vendors.md](docs/vendors.md) (Chinese).

- [中文说明](README.zh-CN.md)
- Design (Chinese): [docs/design.md](docs/design.md)
- Requirements: Node 22.18 or newer, Git. No other dependencies.

## In Orca

This repository is also an [Orca](https://github.com/stablyai/orca) plugin (Orca 1.4.276 or newer, Git, and Node on your PATH).
Install it, read what it asks for, and approve it:

```sh
orca plugin install speaksoftly/anest
orca plugin install /path/to/anest      # or a folder
```

Open the Anest panel in the right sidebar, write what you want, name the agents to use, for example
`claude:2,codex+low` or `opencode/some-model:2`, and press Start now. One of them begins, and divides when that is faster.
To see a plan first, press Plan it: an agent writes tests and pieces, every test is tried, and one that already passes goes back to be corrected. Then press Start. Questions only you
can answer show up in the panel and as notifications. In a project that uses
Anest, every agent you start in Orca also gets the shared memory as tools. Other projects are left alone. When a goal is done you can open the result, or write what should change and go on.

If Orca says the panel stopped responding, turn the plugin off and on again in Orca's settings. We have seen this once, right after Orca started.

Other programs that support MCP can use the same memory: run `node /path/to/anest/src/cli.ts mcp` in the project folder.

## From the command line

```sh
# From a sentence: one agent begins, and divides into up to five when that is faster
/path/to/anest/bin/anest start "A landing page for my bakery" claude:5

# With a plan first: an agent writes it with tests, then two work on it
/path/to/anest/bin/anest plan "A landing page for my bakery" claude claude:2

# Or with a plan you wrote
cp -r examples/two-agents /tmp/demo && cd /tmp/demo
git init -b main && git add -A && git commit -m start
/path/to/anest/bin/anest goal plan.json     # prints the goal id
/path/to/anest/bin/anest run <goal> claude:2,codex:1   # uses the Claude Code and Codex you signed in to
/path/to/anest/bin/anest ui                 # progress, and questions only you can answer
```

`anest run all claude:2` works through every goal of the project, one after the other, so you can line up work and leave.
A goal that waits for your answer holds up no other.

`anest always "Use pnpm"` records what you want of every agent in every project, whatever its vendor.

`anest report <goal>` tells you what to know about a result: the choices agents made for you, what they left open, and what changed.

Any other command-line agent that reads its task from standard input can join too. Name it in `.anest/agents.json`,
for example `{"mine": ["my-agent", "--some-option"]}`, and use it like the others: `claude:1,mine:2`. `anest trial claude mine` checks that the two really share memory.

The result lands on `anest/<goal>/result`. Your own branches are never changed.

Agents started by `anest run` run commands without asking you each time: Claude Code in its auto mode,
Codex in its workspace sandbox with automatic review. Claude Code runs without your connected services, such as mail and chat. Checks in a plan run with your permissions. A worktree separates their files, but it is not a sandbox. Only run goals you trust.

Agents leave the last 10% of your Claude or Codex plan to you. Change it with `anest keep codex 30`. They then wait for the plan to reset, or hand over to another vendor.
To end a run at a line instead, add `--stop-at 50` (percent of any limit of the plan, also in the middle of work), `--stop-at "5h=50,week=65"` or `--minutes 60`. `anest plan` takes them too, and the Orca panel has them under "Stop at".

To work on one map from two computers, run `anest host git`. The shared memory and unfinished work pass through that
repository, so it must be private. For a public project, make a separate private one: `anest host git <address>`.
The host runs the checks on what a joined computer sends, so only invite computers you trust with the host itself.

On Windows, use Git for Windows and run `bin\anest.cmd` instead of `bin/anest`.
The core, real agents and the Orca panel have run on Windows. On a Mac only the automatic tests have run, and passed: not yet Orca or real agents.
With real models, Claude and Codex, and Codex, DeepSeek and Tencent Hunyuan, have taken over from each other on small tasks. Large tasks have not been tested yet: see [docs/vendors.md](docs/vendors.md) (Chinese).

## When several agents are worth it

We gave four tasks to one agent, to one agent with helpers, to a goal map planned beforehand, and to an agent that may
divide, three times each, all Claude Code with Sonnet. The rules for judging were fixed beforehand.

| average time and cost at list prices | much to write (2 tasks) | rules to find out first (2 tasks) |
|---|---|---|
| one agent | 1034 s, $2.66 | 645 s, $2.10 |
| one agent with helpers | 1117 s, $9.13 | 518 s, $3.32 |
| goal map, planned beforehand | 810 s, $6.57 | 724 s, $2.73 |
| **an agent that may divide** | **439 s, $3.98** | **586 s, $1.82** |

Where much was to be written it divided every time, and was as good as one agent in less than half the time, for about one
and a half times the money. Where the rules had to be found out first it never divided, and planning beforehand did worst.
Dividing makes such work faster, not better, and one agent stays the cheapest where much is to be written. This is one model and at most five copies.

A later test had a task too big for one agent in 30 minutes. Dividing into 8 scored 89.8 points of 100 on average, one agent 65.6, for about four times the money.
This is one small model (Haiku), one task and three runs each, so don't expect the same of every task.

[This experiment](bench/shapes/README.md) and [the four before it](bench/README.md) are public with all their data.

Only Claude Code can copy itself so far. Other agents take a part with a written task and the files, which was as good in our test, but took about a fifth to a third longer and cost more.

## Develop

```sh
npm test                  # the core
orca plugin check .       # draws every state of the panel
```

## License

[MIT](LICENSE). The website's fonts are under the OFL: [Geist](website/geist-LICENSE.txt), [Smiley Sans](website/smiley-LICENSE.txt) and [Noto Sans SC](website/noto-LICENSE.txt), the last two cut down and renamed. Anest is an independent project and not made by the makers of Orca.
