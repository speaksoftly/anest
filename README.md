# Anest

![The Anest panel in Orca, with an example project](assets/panel.png)

One person leading a self-organising fleet of agents. Public beta. [Website](https://speaksoftly.github.io/anest/en/)

Agents have no fixed roles and no manager. They share a **goal map**: what is wanted, what is known,
what is still missing, and the check that proves each missing piece is done. Agents claim gaps, work in
isolation, and only work that passes its check reaches the shared result.

The map is also a **shared memory** for agents from different vendors: facts, dead ends, decisions and
handoffs, plus the files of unfinished work. Another model can continue without the conversation.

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
`claude:2,codex+low` or `opencode/some-model:2`, and press Plan it. The first of them plans it with tests, in pieces when it is big.
Every test is tried first, and one that already passes goes back to be corrected. Press Start to let the fleet work. Questions only you
can answer show up in the panel and as notifications. In a project that uses
Anest, every agent you start in Orca also gets the shared memory as tools. Other projects are left alone. When a goal is done you can open the result, or write what should change and go on.

Other programs that support MCP can use the same memory: run `node /path/to/anest/src/cli.ts mcp` in the project folder.

## From the command line

```sh
# From a sentence: an agent writes the plan, then two work on it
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
The core, real agents and the Orca panel have run on Windows. It has not been run on a Mac yet.
With real models, Codex, DeepSeek and Tencent Hunyuan have taken over from each other. Claude and another vendor taking over from each other has not been tested yet: see [docs/vendors.md](docs/vendors.md) (Chinese).

## When several agents are worth it

We gave the same task to one agent, to a manager with five workers, and to five agents around the goal map, six times
each, all Claude Code with Sonnet. It has ten pieces, some of them large and able to go side by side. All got everything right.

| | average time | tokens |
|---|---|---|
| one agent | 273 s | 119,000 |
| manager and five workers | 205 s | 361,000 |
| goal map, five agents | 182 s | 347,000 |

Several agents are faster on large work that can go side by side, for about three times the tokens. One agent is faster and
cheaper on work of a minute or so, so planning gives a small goal to a single agent. This is one task only.
[All four experiments](bench/README.md) are public, also those the goal map did not win.

## Develop

```sh
npm test                  # the core
orca plugin check .       # draws every state of the panel
```

## License

[MIT](LICENSE). The website's fonts are under the OFL: [Geist](website/geist-LICENSE.txt), [Smiley Sans](website/smiley-LICENSE.txt) and [Noto Sans SC](website/noto-LICENSE.txt), the last two cut down and renamed. Anest is an independent project and not made by the makers of Orca.
