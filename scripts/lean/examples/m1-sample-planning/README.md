# M1 sample: a new project, onboarding or a feature request

A synthetic, offline prompt set for `scripts/lean/trigger-pairs.mjs` (#3976, slice 1, AC-1220203-1). Use it to compare a
shorter skill description with the current one on the same tasks. Every choice in it is simulated. It is not an
observed run and not release evidence. Running it calls no model and uses no network.

All six requests share one goal, a reading-list app, and differ only in where the person stands:

- `idea`: an empty folder; the product doesn't exist yet.
- `join`: an existing repo the person has never seen, with no project notes yet.
- `new`: a project that is already set up and known; a feature or a fix.

The prompts never name a skill or use a slash command.

## Files

| File | What it is |
|---|---|
| `before.json` | Simulated choices with the current descriptions: all 12 rows (6 prompts × 2 hosts) pick the expected skill. |
| `after.json` | Simulated choices with shorter descriptions: one regression, `m1-plan-03` on `codex` picks `idea` instead of `join`. |
| `expected.txt` | The report the command below prints. |

Each row is in the format `trigger-pairs.mjs` reads: `id`, `host`, `expected`, `chosen`, plus `simulated: true` and the
readable `prompt`. The tool reads only the first four and never prints prompts, IDs or hosts.

| ID | Expected | Why |
|---|---|---|
| `m1-plan-01` | `idea` | An empty folder and a product that does not exist yet. |
| `m1-plan-02` | `idea` | Starting from nothing: the product has to be worked out first. |
| `m1-plan-03` | `join` | An existing repo the person doesn't know, with no project notes yet. |
| `m1-plan-04` | `join` | Taking over someone else's code: onboarding, not inventing a product. |
| `m1-plan-05` | `new` | A feature for a project that is already set up and known. |
| `m1-plan-06` | `new` | A fix to the known project. |

## Replay it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-sample-planning/before.json scripts/lean/examples/m1-sample-planning/after.json
```

Compare the output with `expected.txt`: 12 measured, 11 retained, 1 changed. Add `--json` before the paths for the same
counts as JSON. The one changed case is the simulated `join` → `idea` regression: onboarding graded as new project
discovery. The same case on `claude` is unchanged, and each host is its own pair.

## Replace the simulated choices with saved observations

1. Copy `before.json` and `after.json` outside the repository, for example to `~/onrails-observations/planning/`.
   Observations stay local. Don't commit them here.
2. For each host, start a fresh session in the matching folder state: an empty folder for `idea`, an unfamiliar repo
   with no `docs/state.md` for `join`, a set-up project for `new`. Use the current descriptions for `before`, the
   shorter ones for `after`. Give it the row's `prompt` as written.
3. Write the skill the session actually loaded in `chosen` and set `simulated` to `false`. If you didn't see a choice,
   set `chosen` to `""`. An empty choice counts as unavailable, never as correct.
4. Run the command above on your two copies. The report holds counts only.
