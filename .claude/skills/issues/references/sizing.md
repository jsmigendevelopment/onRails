# Sizing: scoring an issue and writing a Size line the check reads

Load at step 6, when you score an issue's complexity or correct a `Size:` line that `check-issue-size.mjs` refused. The check is the source of truth: its `ESTIMATE` shape, `LIMIT`, `LOOP_CORE_LIMIT`, `PLAN_TARGET` and `LOOP_CORE` list win over this page, and its message names what to fix.

## Scoring complexity

Score the hardest part, not the line count.

| Score | Looks like |
|---|---|
| 1–2 | Copy, styling or config. One file, no logic. |
| 3–4 | One screen, form or endpoint on an existing module, copying the nearest example. |
| 5–7 | A new module end to end (table, service, API, screen), or rules with edge cases: permissions, money, time. |
| 8–10 | Several modules, a new outside service, a data migration, or something the repo has never done. Split it. |

## The Size line the check reads

Write one total, like `Size: about 600 lines · <files or modules>`:

- an optional "about", "~", "roughly" or "up to";
- one number or a range, each with an optional `k` (`1.2k`, `600-700`);
- then "lines" or "loc".

Tests count: add them into the one total, never as a second number after a `·`.

| Line | The check says |
|---|---|
| `Size: about 400 lines · cli/test` | passes |
| `Size: roughly 1.2k lines · cli/src` | fails: 1,000 or more, so split it |
| `Size: 800 lines · skills` | passes, with a warning over 700 |
| `Size: 300 lines · tests: about 200` | fails: a second estimate after a `·` |
| `Size: big` | fails: no estimate it can read |
| `Size: exception: n/a` | fails: no reason (a placeholder counts as none) |
| `Size: about 2,400 lines · exception: a mechanical rename across every module` | passes |
| `Size: split into #12, #13` | passes while #12 and #13 are open and the parent isn't ready |

## The loop-core case

The loop core is the trust, preflight and procs scripts in `.agents/skills/ask/scripts/`, `.agents/skills/coordinate/scripts/` (the gate too), `.agents/skills/pr-review/scripts/`, and `cli/src/`. A path matches from its start, with or without `.agents/skills/`. Prose, a skill's text or a look-alike path never matches (decision 1265-1).

| Modules line | Size line | The check says |
|---|---|---|
| `- **Modules:** cli/src/doctor.mjs` | `Size: about 600 lines · cli/src` | fails: loop core splits at 500, and it names `cli/src/doctor.mjs` |
| `- **Modules:** cli/src/doctor.mjs` | `Size: about 200 lines · cli/src` | passes |
| `- **Modules:** .agents/skills/coordinate/SKILL.md` | `Size: about 600 lines · skill text` | passes: skill text keeps 400 and 1,000 |

## Correcting a refused line

1. Read the check's message: it names the issue and the gap.
2. Fix the line in the shape above, or split the issue into child issues, each with its own Size line.
3. Run the check again. **Done when** it exits 0.
