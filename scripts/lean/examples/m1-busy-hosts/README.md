# m1-busy-hosts: build use split by host

A synthetic busy session for #3339 (slice 5). A Claude Code transcript invokes `build` twice. A Codex transcript only reads build's entry file. `scripts/lean/usage-by-target.mjs` shows each count under its own host, so a maintainer can tell adoption on one client from reads on the other.

The inputs are made up. No worker log is in this folder.

## Run it

From the repository root:

```sh
node scripts/lean/usage-by-target.mjs --skills scripts/lean/examples/m1-busy-hosts/skills --claude scripts/lean/examples/m1-busy-hosts/claude --codex scripts/lean/examples/m1-busy-hosts/codex
```

## Worked result

```
Skill use by target, from Claude Code 1 log files (2 lines) and Codex 1 log files (1 lines).

| Skill | Claude Code invocations | Claude Code loads | Codex invocations | Codex loads | Total invocations | Total loads |
|---|---|---|---|---|---|---|
| build | 2 | 0 | 0 | 1 | 2 | 1 |
| (other) | 0 | 0 | 0 | 0 | 0 | 0 |
```

## How to read it

- **Claude Code invocations 2:** the two `Skill` tool calls for `build` in `claude/session.jsonl`. An invocation loads no file here, so Claude Code loads stay 0.
- **Codex loads 1:** the one `cat .agents/skills/build/SKILL.md` in `codex/rollout.jsonl`. Reading the entry file is a load, not an invocation, so Codex invocations stay 0.
- **Totals 2 and 1:** the sum across both hosts. The totals alone can't tell which host did what. The per-host columns can.
- **(other) 0:** no call named a skill outside `skills/`.

## Use your own logs

| Example input | Substitute for a real run |
|---|---|
| `--claude scripts/lean/examples/m1-busy-hosts/claude` | Your Claude Code transcript folder or `.jsonl` files. The flag repeats. |
| `--codex scripts/lean/examples/m1-busy-hosts/codex` | Your Codex rollout folder or `codex exec --json` logs. The flag repeats. |
| `--skills scripts/lean/examples/m1-busy-hosts/skills` | Leave the flag out to count against the kit's real `.agents/skills`. |

The command reads the logs where they are and prints only skill names and counts. Add `--json` for the same counts as JSON.
