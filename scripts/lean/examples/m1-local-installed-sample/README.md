# M1 local: which installed projects meet the limit

A synthetic, offline example for #3998, slice 5. Three saved `context-size.mjs --json` reports stand in for three installed projects. `installed-sample.mjs` judges each one against the 8,958-byte M1 limit in `docs/lean-core.md`: one project passes, one is two bytes over on one host, and one is incomplete because it omits a host. The incomplete one stays out of the pass rate. No real install, no network, no model call. It takes a second.

## Run it

From the repository root:

```sh
node scripts/lean/installed-sample.mjs scripts/lean/examples/m1-local-installed-sample/p1.json scripts/lean/examples/m1-local-installed-sample/p2.json scripts/lean/examples/m1-local-installed-sample/p3.json
```

The output should match `expected.txt` in this folder:

```text
M1 target across 3 projects (limit 8958 B per target, docs/lean-core.md)

project 1: within on every target
project 2: over by 2 B (codex +2 B)
project 3: incomplete, unavailable (codex missing)

within: 1  over: 1  incomplete: 1
measured: 2 of 3 (incomplete projects are left out of the measured count)
largest measured excess: 2 B
```

The command exits 1 because a project is incomplete. The report still prints in full. Add `--json` before the first file for the same result as data. `cli/test/lean-m1-local-installed-sample.test.mjs` replays that JSON.

## Inputs

| File | What it is |
|---|---|
| `p1.json` | A saved pair at the limit. `claude-code` and `codex` each load 6,000 bytes of instructions, 2,500 of skill listings and 458 of hook output: 8,958 each. |
| `p2.json` | One host over. `claude-code` loads 5,900 + 2,500 + 458 = 8,858. `codex` loads 6,002 + 2,500 + 458 = 8,960. |
| `p3.json` | A host omitted. Only `claude-code` is there, at 5,000 + 1,600 + 400 = 7,000. There is no `codex` entry. |
| `expected.txt` | The worked result of the command above. |

The byte counts are made up. No real project was measured.

## Expected counts

| Project | Claude Code | Codex | Result | Why |
|---|---:|---:|---|---|
| project 1 | 8958 | 8958 | within | Both hosts at the limit. The limit is inclusive. |
| project 2 | 8858 | 8960 | over by 2 B | Codex is 8,960 minus 8,958 over. One host over is enough to fail. |
| project 3 | 7000 | absent | incomplete | No Codex evidence. It isn't counted as within, even though its one host is under. |

| Count | Value |
|---|---:|
| projects | 3 |
| measured | 2 |
| within | 1 |
| over | 1 |
| incomplete | 1 |
| largest measured excess | 2 B |

## How to read it

- The pass rate is within over measured: 1 of 2. Project 3 isn't in the denominator, and it isn't a pass.
- A project passes only when every host is at or under 8,958. One host over makes the project over.
- The largest excess comes from measured projects only. An incomplete project adds nothing to it.
- Projects are named by position on the command line, never by path. These are UTF-8 byte counts, not billed tokens.

## Substitute your own inputs

Save one report per installed project, each run in that project's own root, and keep the files local:

```sh
(cd <project root> && node <onRails checkout>/scripts/lean/context-size.mjs --json) > p1.json
node scripts/lean/installed-sample.mjs p1.json p2.json p3.json
```

A real report lists the same two targets, `claude-code` and `codex`. It holds only target names, part names, source paths and byte counts.
