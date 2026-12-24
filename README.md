# Anest

One person leading a self-organising fleet of agents. Early alpha.

Agents have no fixed roles and no manager. They share a **goal map**: what is wanted, what is known,
what is still missing, and the check that proves each missing piece is done. Agents claim gaps, work in
isolation, and only work that passes its check reaches the shared result.

- Design (Chinese): [docs/design.md](docs/design.md)
- Requirements: Node 22.18 or newer, Git. No other dependencies.

## Try it

```sh
cp -r examples/two-agents /tmp/demo && cd /tmp/demo
git init -b main && git add -A && git commit -m start
/path/to/anest/bin/anest goal plan.json     # prints the goal id
/path/to/anest/bin/anest run <goal> 2       # uses the Claude Code you installed and signed in to
/path/to/anest/bin/anest ui                 # progress, and questions only you can answer
```

The result lands on `anest/<goal>/result`. Your own branches are never changed.

Agents started by `anest run` can run shell commands with your permissions, and so can the checks in a
plan. A worktree separates their files, but it is not a sandbox. Only run goals you trust.

On Windows, use Git for Windows and run `bin\anest.cmd` instead of `bin/anest`.
Windows support has not been tested yet.

## Develop

```sh
npm test
```
