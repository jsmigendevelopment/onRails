# Insights records

One small JSON file per event, in `docs/insights/<UTC yyyy-mm-dd>/`, committed with the work (#281). Only the writer makes them:

```
node .agents/skills/coordinate/scripts/insights.mjs write <kind> key=value ...   # writes the file, prints its path
node .agents/skills/coordinate/scripts/insights.mjs line <kind> key=value ...    # prints the comment form
```

Exit 2 names the bad field and writes nothing. Exit 1 is any other failed write. Never make up a value: leave it out.

**Recording one event, such as a wait?** Read to the stop line. Cost, usage and size records come after it.

## The envelope (every kind)

`v` (1), `kind`, `at` (exactly what `new Date(...).toISOString()` writes, such as `2026-11-28T01:58:18.236Z`: milliseconds and a `Z`, no offset, nothing else; `ONRAILS_NOW` sets it in tests), `issue`, `pr`, `sha` (40 hex or null), `job`, `tool`, `model`, `effort`, and optional `model_from`. Pass `model=` and `effort=` from your own session, the way preflight's `--model`/`--effort` take them. Left out, they are `unknown`. Never write the one the routing table asked for. Either one `unknown`? Add `model_from=<why>`: where you looked (#129).

A project that keeps model names out of everything it pushes sets `[insights] model = "unknown"` in `docs/profile.toml` (onRails does). The writer then records `model: "unknown"` with `model_from: "profile-forbids-model-names"`, whatever it is given, and `pr-review`'s `check-review.mjs` refuses a draft verdict that holds a model ID such as `claude-<family>-<version>` or a display name (a family word directly followed by a version number), naming the line and the switch (#1935, #1940). Both read the profile of the checkout they run in, from any subfolder (`CLAUDE_PROJECT_DIR` first), and outside any checkout the profile of the checkout the script lives in. Spaces or an indent in the header and a quoted `"model"` key read the same; a dotted key, an inline table or any other value refuses (writer exit 2, checker exit 1) rather than reading as off.

Optional `source=board`: a record from `board.mjs` (#346) needs only the envelope.

Text is capped at 200 characters. A list is comma-separated or a JSON list, and holds text items (check's `commands` holds objects).

Numbers (#411) run from 0 to `Number.MAX_SAFE_INTEGER` (9007199254740991). An `int` field (`issue`, `pr`, `lines`, review's `round`, `must` and `nice`, fix-round's `fixed`, gate's `issues_done`) is a whole number. A `num` field (`waited_minutes`, touch's `minutes`, gate's `hours_to_ready`, and a command's `seconds`) may be a fraction (`95.5`).

## The kinds

| Kind | Fields (required in bold) |
|---|---|
| `job` | **outcome** (`started`, `pr-opened`, `finished`, `handed-off`, `stopped`, `failed`, `swept`, `paused`, `ended`, `pass`, `fail`), started, ended, send_back (`size`, `review-must`, `checks`, `infra`, `process`; only with outcome `fail`, `failed`, `stopped` or `handed-off`), lines (only on `job=size-check` with outcome `pass` or `fail`, and then `sha` is required), usage (an object: see "What a run used"). See "What a run cost" and "A pull request's size" |
| `check` | **commands** (JSON list of `{name, result: pass\|fail\|skipped, seconds}`, exactly those keys; `name` is 1 to 200 characters with no control, format, line-separator or paragraph-separator character, such as a newline, tab, zero-width space or U+2028; #411, #465), failed_step (null on a pass), flaky_rerun, state (`success`, `failure`), fence, scope (`full`, or `build` for build and typecheck only; `mark-check.mjs --scope`, #2262: `saved-pass.mjs` counts only `full` or no scope, which every older record has). usage (as on `job`). The local gate's `mark-check.mjs --record <file>` writes it (#331). A reviewer that runs the checks itself ends its verdict comment with a `line check` instead (#417); harvest keeps it only under the rule in "Harvest, land and the merge step" (#441). That record's `fence` holds only the fence's name (`bubblewrap`, `sandbox-exec`, `none`); the gate's own record keeps the whole first `Fence:` line |
| `review` | **round**, **verdict** (`pass`, `changes`), **must**, **nice**, categories |
| `fix-round` | **round**, **fixed** |
| `ask` | **rule** (`<path>:<line>`, `hook:<event>` or `missing`), **level** (`blocker`, `decision`, `fyi`), waited_minutes, full_should_prevent, rule_ok, title (no control characters), answered (the first ask's file name; needs waited_minutes). See "Stops, waits and asks" |
| `touch` | **what** (`sign-in`, `merge`, `yes`, `paste`, `answer`, `other`), **minutes** |
| `merge` | **conflicted** (files) |
| `rollback` | **why**, **place** (`test`, `production`) |
| `block` | **check**, **rung** |
| `gate` | **pass**, **issues_done**, **hours_to_ready** |
| `note` | **kind_of** (`went-right`, `went-wrong`, `look-again`), **belongs** (`project`, `kit`, `tool`), **text**, links (record file names; required unless `went-right`) |

## Stops, waits and asks (#334)

- **The ask.** `notify.mjs` writes the first record after it decides the ping, from both ways in. `--rule <path>:<line>` names what made the agent stop, and `rule_ok` says whether that line is in a file inside the repo. No `--rule`: `rule: "missing"`. A hook writes `hook:<event>` (`hook:Notification` for a permission prompt). `full_should_prevent` is true on Full unless `--always-stop` was passed. No writer in the repo, or a failed write: the ping is unchanged, and the JSON says why under `record`.
- **The answer.** The agent that acts on the answer runs `insights.mjs write ask answered=<the first record's file name>`. The writer counts `waited_minutes` from the first record's `at` and copies its rule, level, issue, pr and title. It refuses a passed `waited_minutes`, a name it can't find, an answer to an answer, and a time before the ask.

## Where each lands

- **A builder** writes its own records on its branch and commits them with the work.
- **A reviewer** commits nothing: it runs `line` and puts the printed `<!-- onrails-insights {...} -->` at the end of its verdict comment.
- **The coordinator** writes the rest in its own checkout of main. A record file is the writer's exact bytes, at most 16 KB. Then see "Harvest, land and the merge step".

## The file name

`<hhmm>-<kind>-<n>-<id>.json`: `n` is the PR, else the issue, else 0; `id` is 6 random hex characters, so two branches never write the same name (decision 329-1).

**Recording one event?** Stop here. Below: refusals, harvest and landing, the run line, cost, usage and size, examples, the weekly report.

## What `write` and `line` refuse

`write` and `line` refuse three more things a record file on main may still hold (#749), so a reviewer finds the mistake as it prints, not at the merge step: a `review` or `check` record with no `sha`; a `job` whose `job` starts `review-` with no `sha`, or with no `pr` (local mode has no pull request: it names `issue=<n>` instead); and a `review-` job whose `outcome` isn't `pass` or `fail` (`pass` for approve, `fail` for request changes, never `finished`). A build job's `outcome=finished` or `pr-opened` needs none of this. Reading a record (`validate`, harvest, `has-records`, `carry`, `land --verify`) never applies them. Pass the full 40-character sha and the pull request's number, and run it again.

## Harvest, land and the merge step

- **Harvest.** After each merge, `insights.mjs harvest --pr <n> --repo <owner>/<repo>` saves the reviewers' lines in the coordinator's checkout of main. The author must pass `trust.mjs` and be its own account or one listed as `"<login>:<id>"` under `[insights] writers = ["<login>:<id>"]` in `docs/profile.toml` (the list may span lines; `gh api users/<login> --jq .id` gives the ID). It trusts the numeric user ID, never the login alone: a comment whose login matches but whose ID doesn't is skipped and named, and an entry with no ID isn't trusted (#408). A `check` line is kept only from a comment that reports the run (#441): its first line is `Checks: pass|fail @ <sha>`, or `Code review: approve|request changes @ <sha>` (the reviewer's verdict comment) with exactly one `Checks: pass|fail @ <sha>` at the start of a later line. That sha is the record's `sha`, and `pass` fits `state: success`, `fail` fits `state: failure`. Any other `check` line is skipped and named, and the other kinds are kept as before.
- **Land.** At the end of each sweep, `insights.mjs land` holds the records until 12 are pending or the oldest is 90 minutes old (`land --now`, which `afk` and `back` run, skips the hold), then opens one records-only pull request, or adds to the one already open, and `land --verify <pr>` is its review (`coordinate` step 10, decisions 332-1 and 332-2).
- **The merge step** (`coordinate` step 7, #333) merges a pull request only when `insights.mjs has-records --pr <n> --sha <sha>` finds its job, check and review records at the exact head, after a harvest. After a clean merge of main into a reviewed branch, `insights.mjs carry --pr <n> --from <reviewed sha> --to <merge sha>` writes the merge commit's job (`job=carry-review`) and review records (decision 333-2). Never write a missing record by hand: re-run the job that makes it. Local mode (`local-mode.md`, step 5, #415) has no pull request, so it runs `insights.mjs has-records --issue <n> --sha <sha>`, which matches the records' `issue` field, with the same rule.

## Which model did which job (#129)

- **The run line.** `line job` prints the comment, then one line people read on GitHub: `Run: <job> · <model> · <effort> · <time> · #<pr> @ <sha>`. Pass `started=<UTC time>` (`date -u +%Y-%m-%dT%H:%M:%SZ` when the run starts) for the time; with none, or one that isn't a UTC time, it says `unknown`. The builder's pull request body ends with one (`outcome=pr-opened`), and so does every reviewer's and QA's verdict.
- **Not in commits.** The model and effort are recorded in the pull request's insights records, never in a commit message (#1879).
- **The log.** `node .agents/skills/coordinate/scripts/insights-runs.mjs --pr <n>` (or `npx onrails runs --pr <n>`) prints a pull request's chain, oldest first, with each run's model, effort and time; `--issue <n>` the same from the issue, `--day <yyyy-mm-dd>` one day, and `--pr <n> --brief` the one line `/back` gives. A build's time runs from its start record.
- **No account field.** A record has no top-level account field, so the writer refuses `account=` (decision 129-1). The one place a record names an account is the usage object's short alias, below (decision 2079-1).

## What a run cost (#380)

A builder's finish record and each reviewer's job line carry the envelope's `model` and `effort`: data for picking them per job (`routing`). A run that sent the work back adds `send_back`, the reason:

| Reason | Who writes it |
|---|---|
| `size` | `coordinate` 6.1.1: `pr-size.mjs --record` (see "A pull request's size", #427). Local mode writes its own, as `local-mode.md` step 3 says |
| `review-must` | `pr-review` and `pr-security`, on request changes |
| `checks` | `qa`, when an acceptance check failed. The local gate's own red run is its `check` record with `state: failure` |
| `infra` | `qa` when the preview or browser wouldn't run; `build` when it stopped on the machine, a tool or a service |
| `process` | `build`, when a rule or a gate stopped it |

Records from before #380 have none of these fields and stay valid. Records from before #1098 may hold `usage_before`, `usage_after`, `usage_from` and their window fields: they stay valid, nothing reads them, and the writer refuses them (decision 1098-1). So does an old record of kind `usage`.

## What a run used (#2079)

A `job` or `check` record can carry a `usage` object: how much of the subscription plan the run's account used, before and after the run, and the token counts the tool reported. It is data for measuring cost per job type, nothing more. **Nothing in the kit reads it to stop, slow, pace, switch accounts or report a limit** (decision 1098-1 still holds; decision 2079-1 allows the recording). `cli/test/insights-usage.test.mjs` fails any kit script but the writer (`insights.mjs`, `insights-sample.mjs`, `insights-usage.mjs`) that reads into it.

- **Pass** `usage.account_alias=<alias>` (or set `[usage] account = "<alias>"` in the profile), and optionally `usage.window=five_hour|seven_day`, `usage.concurrent_runs=<n>` (runs on the same account at once, this one included, so a reader knows the change is shared), and one of `usage.codex_json=<file>` (the `codex exec --json` output) or `usage.claude_json=<file>` (Claude's `--output-format json` or `stream-json` output). No alias anywhere: no usage object. A bare `usage=` is refused: the writer makes the object.
- **The alias** is a short label, as `[accounts.<key>]` names one: 1 to 24 letters, digits, `-` or `_`. The writer refuses one with `@` (an email), `/`, `\`, a leading `~` or `.` (a path), or a token's shape (a prefix such as `sk-` or `ghp_`, or 16 letters and digits in a row), and never repeats the value in its message. `validate` refuses the same, so harvest and `land` keep a leaky record off main.
- **The samples** come from the JSONL file `[usage] samples = "<absolute or ~/ path>"` names, in `docs/profile.toml` or `~/.onrails/profile.toml` (the project's first, key by key). A sibling app writes it; the kit never samples. One row per line: `{"at": "<ISO time with zone>", "account_alias": "<alias>", "window": "five_hour", "util": <0 to 100>}`. `util_before` is the newest row for the alias and window at or up to 60 minutes before `started` (a start record's own `at`); `util_after` the newest after `started`, up to `ended` or `at`. Each keeps its `sampled_at_` time.
- **Unknown values are `null`,** with `unknown_reason` saying why: `no sampler` when the profile names no samples file, or no row, no `started` time, a file it can't read, or tool output with no token counts. `source` is `samples-file` when the file was read.
- **Tokens** (`input`, `cached_input`, `cache_creation`, `output`, `reasoning`, and `semantics`): codex's `turn.completed` counts summed over the run (`codex-turn-completed`; codex reports no cache creation), or the last `result` event of a Claude run (`claude-result`; Claude reports no reasoning count). A count the tool didn't report is `null`, never estimated.

## A pull request's size (#427)

`pr-size.mjs <n> --repo <owner>/<repo> --record issue=<issue> model=<model> effort=<effort> tool=<tool>` counts the head and then writes one `job=size-check` record through `insights.mjs write`, in the checkout it runs in (the coordinator's main). Pass `--record` last: it takes only those pairs, and the script sets every other field.

- `lines` is the counted lines (lockfiles, generated files and test fixtures not counted), `sha` the head that was counted, `pr` the pull request (`null` for a local diff).
- `outcome` is `pass`, also for a size exception, or `fail` with `send_back=size` when the head is at 1,000 counted lines or more with no exception. A fail with `lines` under 1,000, or without `send_back=size`, is refused.
- A count that can't be recorded is exit 2, and it says so (`Couldn't record the size`). A count that can't be made writes nothing.
- The weekly report reads a pull request's size as `lines` on its last size-check record in the week. A pull request with none is `unknown`. Older size-check records have no `lines` and stay valid.
- A size-check record is the coordinator's own count, not a review run: `has-records` and `carry` don't take it for the review job.

## One example per kind

Each line is the envelope (`issue`, or `pr` and `sha`; add `model=`, `effort=` and `tool=` as above) plus its kind's fields.

```
insights.mjs write job job=build issue=12 sha=<40 hex> outcome=started
insights.mjs line job job=review-code pr=40 sha=<40 hex> outcome=fail send_back=review-must model_from="get_session: no effort shown"
insights.mjs write job job=build issue=12 outcome=finished started=<UTC time> usage.account_alias=work usage.codex_json=<file>
insights.mjs write check pr=40 sha=<40 hex> 'commands=[{"name":"lint","result":"pass","seconds":4}]'
insights.mjs line review pr=40 sha=<40 hex> round=1 verdict=pass must=0 nice=2 categories=naming,tests
insights.mjs write fix-round pr=40 round=2 fixed=3
insights.mjs write ask issue=12 rule=.agents/skills/build/SKILL.md:88 level=decision waited_minutes=30 full_should_prevent=true
insights.mjs write touch pr=40 what=sign-in minutes=5
insights.mjs write merge pr=40 conflicted=CHANGELOG.md,docs/state.md
insights.mjs write rollback pr=40 why="health check failed" place=test
insights.mjs write block issue=12 check=install rung=3
insights.mjs write gate pass=Works issues_done=9 hours_to_ready=14.5
insights.mjs write note issue=12 kind_of=went-wrong belongs=kit text="the preview URL was stale" links=1432-job-12-a1b2c3.json
```

The master of the format is `scripts/insights-record.mjs` (`validate`, `fileName`, `parseLine`); `sync-skills.mjs` copies it next to the writer and into `cli/src/`.

## Weekly report

**weekly report** (#381): `node .agents/skills/coordinate/scripts/insights-week.mjs --skip <week>` in your checkout of main, where `<week>` is the `yyyy-Www` on the `Weekly report:` line of `docs/state.md` (`none` when there's no line, which reports). It only reads the records. It printed a report? Send one ℹ️ FYI: a short summary as its title (`Weekly report <week>: <n> builds, <n> send-backs`), the report as `--message`, and `npx onrails insights --week <week>` to print it again. Then set that line to `Weekly report: <week>`, adding it when it's missing.
