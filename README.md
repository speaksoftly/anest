# Anest

One person leading a self-organising fleet of agents. Early alpha.

Agents have no fixed roles and no manager. They share a **goal map**: what is wanted, what is known,
what is still missing, and the check that proves each missing piece is done. Agents claim gaps, work in
isolation, and only work that passes its check reaches the shared result.

The map is also a **shared memory** for agents from different vendors: facts, dead ends, decisions and
handoffs, plus the files of unfinished work. Another model can continue without the conversation.

- Design (Chinese): [docs/design.md](docs/design.md)
- Requirements: Node 22.18 or newer, Git. No other dependencies.

## Try it

```sh
cp -r examples/two-agents /tmp/demo && cd /tmp/demo
git init -b main && git add -A && git commit -m start
/path/to/anest/bin/anest goal plan.json     # prints the goal id
/path/to/anest/bin/anest run <goal> claude:2,codex:1   # uses the Claude Code and Codex you signed in to
/path/to/anest/bin/anest ui                 # progress, and questions only you can answer
```

The result lands on `anest/<goal>/result`. Your own branches are never changed.

Agents started by `anest run` run commands without asking you each time: Claude Code in its auto mode,
Codex in its workspace sandbox with automatic review. Checks in a plan run with your permissions. A worktree separates their files, but it is not a sandbox. Only run goals you trust.

On Windows, use Git for Windows and run `bin\anest.cmd` instead of `bin/anest`.
Windows support has not been tested yet.

## Develop

```sh
npm test
```
