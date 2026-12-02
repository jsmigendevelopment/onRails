# Finding edge cases before implementation and deciding what blocks a PR

**Current · 2026-12-01 · Fact-checked 2026-12-01 · Re-check 2027-03-01**

## The question

What should a fresh builder do before the first edit, and what evidence should an independent reviewer require before sending a patch back?

**Success criterion (proposed).** Move discovery of in-scope failures earlier, reduce repeat review and split work, and preserve detection of real defects. Include the builder's time when comparing costs.

**Constraints.** Full automation, one independent code review per PR in this repository, local checks on the exact head, and longstanding mandatory stops [c01, c05]. The coordinator freezes the issue's acceptance checks and exclusions at build start [c04]. The owner describes most builders as Codex [c13]. The kit has no tracked `docs/vision.md` at the studied revision [c24]. [Project stack](../stack.md) · [Owner's brief](plan-and-review/briefs/author.md)

## Summary

**Proposed choice · medium confidence.** Have the builder publish a short pre-mortem after reading the relevant code and before changing it. For each in-scope failure, name the reproducer and a runner that can execute it. Before spending a fix round, have the coordinator determine whether the change caused the failure. Keep the five normal-lane blocker categories. Give an independent reader one inexpensive look at a plan only in a pilot on repeat or hard-to-reproduce work.

**What changed on the second pass.** The first pass put the plan and review rule first. The new counts make **failure attribution before each fix** part of that design. Of 29 failed attempts in another project on the same loop, 9 reproduced on main and 3 hit a sandbox limit [c30, c31]. An extra planning agent would still face those conditions. In onRails, 29 of 38 requests for changes came in the first recorded round, and the verdicts cannot identify the reason for each blocker [c27, c28]. I would improve that first review and measure its misses before buying a routine plan review.

## What happened in the loop

| Original issue | PRs parked in the December 1 run | What happened next in that window |
|---|---|---|
| #1136 | #1163, #1168 | Third build opened. |
| #1132 | #1164, #1169 | Third build opened. |
| #1113 | #1147 | Both smaller PRs merged within two hours. |
| #1158 | #1170 | Rebuild design recorded on the issue. |

The six parks came from four original issues [c07, c09, c24]. The supplied #1179 JSON confirms the six closed-unmerged PRs. Its review list is empty. The cap reasons come from the retro narrative [c07]. The November 30 retro records a normal-lane ruling around 14:05 UTC. December 1 records a related ruling around 17:15 UTC. The first emphasizes unmet acceptance checks (ACs). The second explicitly includes a counterexample to the change's claim [c08]. [November 30 retro](../retros/2026-11-30-run-afk.md) · [December 1 source receipts](plan-and-review/sources.csv)

**Inference.** These records show where the team had to start over and why reviewers need the rule in their durable instructions. They cannot tell us how many individual rejections a better plan would have prevented or how many were false alarms. The successful split of #1113 also gives a reason to retain the cap.

**What already exists.** The issue writer records checks and exclusions. Risky work already gets a threat list before readiness. The builder reads the issue, copies the nearest example and takes one automatic AC through red, green and refactor at a time. A risky builder also checks the diff before opening the PR [c02, c03]. The reviewer independently checks the diff against the frozen issue. On risky work it already has a bounded rule for blockers. On normal work it can still mark a finding “must fix” without one of those reasons [c04, c05, c11]. The earlier planning study addressed the size of a buildable issue [c13]. [Build](../../.agents/skills/build/SKILL.md) · [Issues](../../.agents/skills/issues/SKILL.md) · [PR review](../../.agents/skills/pr-review/SKILL.md)

### What the onRails verdicts count

**Measured · 2026-12-01-verdict-census [c26–c28].** At the main revision used for this checkout (`3ca89785`), 260 tracked review records span 123 PRs, November 27–29 UTC. All 80 records marked `carry-review` copied approvals to another head [c29]. Including them gives 222 passes, 38 requests for changes, 50 must-fixes and 568 nice-to-haves. For review work, count each of the remaining 180 records once. Retain missing categories and the one missing SHA. Some PRs have multiple heads labeled round one, so its 125 records cover 122 PRs [c48]. Neither the category distribution nor the round counts cover the six December parks. [Counting specification](plan-and-review/runs/2026-12-01-verdict-census/manifest.json) · [All aggregate results](plan-and-review/runs/2026-12-01-verdict-census/results.csv)

| Recorded round | Reviews excluding carry | Pass | Request changes | Must | Nice |
|---:|---:|---:|---:|---:|---:|
| 1 | 125 | 96 | 29 | 40 | 314 |
| 2 | 41 | 36 | 5 | 5 | 60 |
| 3 | 9 | 6 | 3 | 4 | 18 |
| 4 | 4 | 3 | 1 | 1 | 12 |
| 5 | 1 | 1 | 0 | 0 | 5 |
| **Total** | **180** | **142** | **38** | **50** | **409** |

**Where the findings appeared [c28].** Read a row as “verdicts mentioning this tag.” For example, 25 of the 38 requests for changes mention bugs and 21 mention tests. The 34 must-fixes on bugs-tagged reviews could include findings from other categories on those reviews. Of 180 reviews, 102 had multiple tags and 20 had none. The full results preserve less frequent and free-text labels.

| Frequent tag or missing tag | Reviews | Requests for changes | Round 2+ reviews / requests | Must on tagged verdicts | Nice on tagged verdicts |
|---|---:|---:|---:|---:|---:|
| tests | 71 | 21 | 16 / 4 | 24 | 181 |
| bugs | 64 | 25 | 19 / 5 | 34 | 187 |
| code-rules | 44 | 9 | 9 / 1 | 11 | 112 |
| docs | 24 | 3 | 2 / 0 | 3 | 57 |
| conventions | 17 | 3 | 1 / 0 | 5 | 50 |
| instructions | 13 | 3 | 3 / 0 | 6 | 38 |
| untagged | 20 | 0 | 13 / 0 | 0 | 5 |

**Inference.** The 55 reviews in rounds two and later include 46 approvals and 9 requests for changes. Treating each later review as a wasted builder round would miscount the work. The recorded rounds describe reviewer activity. They supply neither elapsed minutes nor an adjudicated list of defects. Recording category and evidence beside each *finding* in #1177 would answer a question the historic tags cannot.

### Why builder attempts failed

**Coordinator-counted evidence · another project on the same loop [c30–c32].** From November 30 00:00 through December 1 18:41 UTC the coordinator hand-classified one FAIL line per failed attempt. Each issue allowed up to three attempts, each with up to two fixes. The denominator below is 29 failed attempts. The number of successful attempts was not supplied. These counts and the onRails review counts describe different units. Only the anonymized tally was available.

| Primary reason on the FAIL line | Failed attempts |
|---|---:|
| Merge-conflict commit failed | 6 |
| Files overlapped an open PR | 2 |
| Timing assertion over limit, attribution unresolved in the tally | 5 |
| Timing assertion also failed on main with relevant inputs untouched | 2 |
| Docs-only change hit tests already failing on main | 3 |
| Sandbox denied the loopback bind needed to reproduce | 3 |
| Fixture already broken on main | 2 |
| Dependency audit already failing on main with identical lockfile | 2 |
| Gate or review still failed after two fixes | 3 |
| Fix produced no usable commit | 1 |
| **Total** | **29** |

**Attribution.** Nine of 29 (31%) were classified as inherited from main, including three docs-only and two other code-untouched timing failures. That is the measured basis for the owner's five-round example. The tally establishes five *attempts* in those two groups, only three explicitly docs-only. Seven of 29 (24%) involved timing, overlapping the inherited group by two. Three of 29 (10%) were sandbox limits. Eight more attempts concerned conflicts or overlapping files. Track those separately when testing whether a better plan reduces builder rework. The state snapshot at the end showed three issues given up after three attempts, nine parked for the owner, seven with attempt counters and four skipped manually. State groups can overlap and cannot be added to the attempt totals [c30–c32].

**Timing and seeded defects · another project on the same loop.** One recorded check took 2.6 seconds against a two-second limit [c47]. The owner attributed timing variance to database flushes and scheduler load and saw builders widen limits [c33]. The elapsed time alone cannot establish how much was spent waiting for storage. The owner also reports that a reviewer caught six of six planted regressions. False positives went uncounted in that run [c33].

## Options compared

The trade-offs and relative costs below are my judgments. The studies measured different tasks and outcomes.

| Design | Where it helps | Cost or failure mode | Proposed use |
|---|---|---|---|
| A. Builder plans after inspecting the code | The person who will write the patch can trace its callers, find a failure and choose a test before the first edit. | A short issue comment and some reading. A template can reward filling boxes. | Default. Size the plan to the change. |
| B. Another agent plans or reviews the plan | A second reader can identify an assumption the builder shares with the issue writer. | Another model call and handoff. A planner briefed before anyone opens the code may prescribe the wrong change. | Pilot one read-only challenge on repeat builds or uncertain reproducers. |
| C. Builder reviews its own diff before the PR | A real patch makes it possible to run the example and inspect the assertion. | Too late to influence the first edit. An extra model pass can repeat the builder's assumptions. | Reuse A's checks before opening the PR. A local model review is optional. |
| D. Calibrate the independent reviewer | Sets a common bar for rejection and gives valid discoveries outside scope somewhere to go. | Reviewer must supply evidence and link follow-ups. An overly narrow rule could hide a new regression. | Pair with A. Allow a demonstrated regression even when nobody predicted it. |
| E. Keep only the present cap and split | Bounds the work on one PR and can produce two genuinely smaller changes. | Repeat builds can pay the same review cost on the original issue [c07, c09]. | Keep as a backstop. |

## Evidence and limits

**A · Builder planning.** Jiang et al. report HumanEval first-attempt pass rates of 48.1% for direct generation, 52.6% for their few-shot baseline and 60.3% for planning followed by generation, all in Table 1 [c14, c49]. A repository study found that a standard navigate–reproduce–patch–validate sequence helped issue resolution, while adding some seemingly sensible phases hurt [c17]. Another SWE-bench Verified study switched planning on and off in the same harness. Success rose 11.6 percentage points with the 30B model and fell 2.0 points with the 550B model, whose mean cost also fell about 30% [c16]. **Inference.** Give the builder a specific question about its patch. Extra planning text has no demonstrated return here. [Jiang et al., Table 1](https://arxiv.org/pdf/2303.06689v5) · [Plan compliance study](https://arxiv.org/html/2604.12147v1) · [Harness ablation, Fig. 6](https://arxiv.org/html/2609.20804v1)

**B · Separate planning.** The PAUSE preprint tests when to supply a plan. A Qwen3-coder executor first investigated a repository. At the first proposed source edit, a separate planner received that investigation and supplied one plan. In the SWE-agent comparison, 325 of 500 Verified tasks were resolved, up from 251 with the unmodified executor. The executor budget was matched. The added planner cost $26.13 across those 500 tasks, about $0.052 per assigned task, excluding executor inference [c15, c39]. Agentless resolved 96 of 300 *Lite* tasks with a fixed pipeline for locating code, proposing repairs and validating candidates with tests [c18]. **Inference.** A second opinion after exploration is a credible alternative on hard repairs. These studies use different benchmarks, models and budgets. Neither compares two onRails builders or measures review rounds. [PAUSE, Table 3](https://arxiv.org/html/2610.29870v1) · [Agentless, Table 1](https://arxiv.org/pdf/2407.01489)

**C · Self-review.** Chen et al. report GPT-4 MBPP accuracy of 72.8% at baseline, 76.0% with simple feedback in their no-execution experiment, and 80.6% with unit-test feedback [c19]. Olausson et al. compared self-repair with using the same budget for new samples. Gains varied and sometimes disappeared. In their small human-feedback experiment, on APPS only, the fraction of repaired programs passing tests rose from 33.3% to 52.6% when humans supplied explanations [c20, c50]. The local retros describe self-checks finding both new regressions and an older defect filed separately [c12]. **Inference.** Use a failing assertion, comparison with main, or worked input to evaluate a suspicion. A builder's own assurance has little value to the independent reviewer. [Chen et al., Tables 2c and 3b](https://arxiv.org/pdf/2304.05128) · [Olausson et al.](https://arxiv.org/pdf/2306.09896) · [Crunch lessons 2–3](../retros/2026-11-30-crunch-lessons.md)

**C/D · Pipeline practice.** Anthropic documents `/code-review low` as a way to focus a local Claude Code review on higher-confidence findings. In the terminal it uses a forked agent and consumes session usage [c22]. Anthropic recommends a separate evaluator where criteria are clear and iteration measurably helps [c23]. **Inference.** Offer the local command when a builder already has Claude. A Codex builder can inspect its diff and run the same check in its own session. Either result is advisory. [Local Claude Code review](https://code.claude.com/docs/en/code-review-local) · [Anthropic's workflow guidance](https://www.anthropic.com/research/building-effective-agents)

**D · Reviewer calibration.** Google's human guidance asks reviewers to avoid piecemeal responses, accept an equally sound choice and distinguish informational comments from requests for a change [c21, c51]. An automated review preprint illustrates the measurement problem. Across 200 PRs its best combined-score configuration (its own tool with Claude-4.6-Opus, SEM-F1 25.1%) matched reference comments with 33.9% precision and 20.0% recall, using a model judge [c25, c52]. Unmatched comments are not necessarily invalid. **Inference.** Fewer comments or faster approval alone cannot establish better review. Sample both rejections and approvals against the actual diff and issue. [Software Engineering at Google, ch. 9](https://abseil.io/resources/swe-book/html/ch09.html) · [OpenCodeReview, §4 and Table 3](https://arxiv.org/html/2608.09290v1)

### Would an inexpensive plan review pay for itself?

**Closest comparison [c40].** Fireworks gave two worker models an advisor across three benchmarks. Its experiment compared a final review with the same review **plus** a pre-build plan consultation. Final review alone matched or beat the two-call version in five of six worker/benchmark combinations. For the Kimi-K2.6 worker on Terminal-Bench, final review alone resolved 72% versus 63% with both calls. Across the ablation the two arms used roughly one versus two advisor calls per task. The advisor was a closed-source frontier model (Claude Opus 4.8 at medium effort) and saw the worker's trajectory [c54]. This tests the added consultation more directly than PAUSE, which tested supplying a plan against an unmodified executor. Neither design measures an inexpensive critique of a builder-written onRails plan followed by independent PR review. [Fireworks ablations and method](https://fireworks.ai/research/open-source-worker-closed-source-advisor) · [PAUSE, Table 3](https://arxiv.org/html/2610.29870v1)

**Evidence from human review [c55].** Across 203 JPL inspections, requirements inspections found a significantly higher density of defects than later ones, and the density fell exponentially toward coding. That shows early documents contain many defects. It does not say what catching the *same* defect later would cost: the readable abstract reports no cost-to-fix comparison, and the scanned PDF could not be checked for one. [Kelly, Sherif and Hops, abstract](https://ntrs.nasa.gov/citations/19920010193)

**Judgment.** Keep the independent code review in both arms. Start a cheap plan-review trial only where a wrong assumption has already cost a build or the proposed reproducer is uncertain. Within that group, compare a builder plan alone with the same plan plus one time-boxed read-only challenge before edits. A challenge asks for one missed caller, failure or untestable assumption and the observation that would distinguish it. The builder may record that the plan stands. An additional sign-off round would confound the comparison.
> The [follow-up dossier on plan review cost](plan-review-cost.md) examines the original inspection data, agent experiments and the break-even point for this pilot.

### What an outside reviewer could add

The present checklist gives bugs one line naming edge cases, errors, empty states, off-by-one errors and races. Other steps already examine AC tests, architecture, regressions and weakening [c05, c34]. **Proposed comparison.** Give each reviewer the same frozen issue, permitted context and diff. The examples below are *probes* for incremental catches. No head-to-head run against the onRails checklist has established a unique catch.

| Reviewer | Documented behavior | Example to test alongside the checklist |
|---|---|---|
| Claude Code `/code-review low` | A forked terminal review looks for correctness bugs in a branch or specified diff. Low effort favors high-confidence findings [c22]. | A valid empty result takes an error branch in an unchanged caller. Does the reviewer trace an actual input across that boundary? [Anthropic](https://code.claude.com/docs/en/code-review-local) |
| Codex review | The local CLI accepts a base, commit or uncommitted changes and can take review instructions. Its review reports prioritized findings [c35]. | Give a Codex builder a fresh read of the completed diff. Can the review show how retrying a partially completed operation repeats one side effect? [OpenAI](https://learn.chatgpt.com/docs/codex/cli) |
| CodeRabbit | Integrates static tools, including ShellCheck on supported shell files [c36]. | A script splits a filename containing spaces. Does a rule diagnostic reveal a reachable bug that the existing gate and reviewer both missed? Deduplicate findings already in lint. [CodeRabbit](https://docs.coderabbit.ai/tools/shellcheck) |
| Copilot code review | Can gather project context and post review suggestions. GitHub says the agentic context-gathering feature uses Actions runners [c37]. | A change breaks a caller outside the diff. Test that hypothesis with an equivalent local context search. This hosted feature depends on Actions, which the kit forbids [c01]. [GitHub](https://docs.github.com/en/copilot/concepts/agents/code-review) |

**External comparison [c38].** Entelligence's vendor benchmark compared eight reviewers on production bugs across five repositories. Its full-results table reports Codex finding 27/67 (F1 45.4%), Claude 29/67 (42.8%), CodeRabbit 32/65 (33.0%) and Copilot 23/67 (22.6%). The vendor evaluated its own competing product, which ranks first (30/67, F1 47.2%). CodeRabbit's denominator of 65 is not explained, and precision counts only matches to the golden set: I think some unmatched reports may still be valid, but the page does not adjudicate them [c53]. Its “Claude” result does not establish the accuracy of today's local low-effort command. The result worth testing here is whether the reviewer that finds *more* defects also costs more to triage. Use outside outputs as leads for an independent reviewer. Use synthetic fixtures for any hosted comparison and keep project code local. [Entelligence methodology and results](https://www.entelligence.ai/code-review-benchmark-2026)

**Evidence gap.** The verdict census measures historical activity. The attempt tally measures reasons for failed attempts. Neither measures the effect of changing the workflow. Published experiments and vendor benchmarks used their own tasks and settings. Local precision, escaped defects, minutes saved and incremental catches over the checklist still need a controlled comparison. [Coverage matrix](plan-and-review/coverage.md) · [Claim register](plan-and-review/claims.csv)

## Recommendation

**Proposed changes, unchanged by the fact-check.** Keep one issue, one builder and one independent reviewer. Put the plan in the existing builder workflow and failure attribution at the point where the coordinator would send a builder back. I would **change #1177 and build it first** as a review-only issue. Keep its five categories, two acceptance checks and targets [c10]. Strengthen its evidence and validation requirements below. Keep coordinator round accounting in a linked change and issue-writing/builder planning in a separate linked change. This lets the pilot distinguish the effect of a fair round count from an effect on defect discovery.

### Before implementation

1. **`issues`, steps 5 and 7.** When writing the issue, state which existing behavior a caller relies on and which boundary matters for this change. Put a known, in-scope negative example directly in a WHEN/THEN acceptance check. If it is already there, reference its ID. Keep the exclusion explicit. For a tiny copy change, an existing check for the affected text and surface can suffice. For risky work, the existing threat list, stance, exclusions and known tests supply this information [c02]. Give the builder the problem and expected result, leaving the implementation open.
2. **`build`, between steps 4 and 5.** Read the nearest implementation, callers and tests, including the fixture or existing data shape they support. Before generating files or editing a test or implementation, post a separate dated comment on the issue (in local mode, its comments section). A credentialless builder hands the note to the coordinator to record. Identify the public entry point and intended change. For each plausible failure, write the trigger, expected observable behavior, AC or existing contract, and the check that could disprove the implementation. Consider old inputs, absent values, repeated operations and partial failure only where the code path makes them relevant. Record an exclusion or open question when one matters. A tiny change can take one line. A risky change refers to its existing threat list and adds only new observations.
3. **Treat the comment as working notes.** Post it separately from the build-start claim. Reviewers derive obligations from the trusted issue revision and the diff [c04]. The builder proceeds after posting, without an approval round. If it exposes a genuine product decision, use the existing scope and automation rules. If implementation reveals another failure, append the case and what exposed it. Do not silently redefine the promise to fit the patch.
4. **`build`, before step 12.** Review the actual diff once against the planned cases and the changed call paths. For a new behavior, see the relevant assertion fail for the intended reason and pass on the patch. For preserved behavior, compare the same example on main and head. Reuse existing coverage where it proves the case. Record the result, fix confirmed in-scope defects, and rerun the affected checks after a fix. Retain the full risky-lane self-check. Neither a general-purpose model critique nor a clean builder checklist grants approval.

**What the issue and builder must specify for a reproducer (proposed).** `issues` names the affected entry point, inputs, expected observation and required capability. `build` verifies a concrete command or fixture in its plan before editing. Record where it runs and what evidence a successful and a failing run would produce. If a sandbox denies a loopback bind, capture the denial and name the coordinator's permitted, isolated test runner for the real socket test on main and head. A deterministic in-process transport can exercise the logic locally. Keep the real socket check when binding or connection behavior is the AC. The coordinator returns both results to the builder. Until then, mark the cause unverified and keep the missing evidence visible.

**For every timed or measured AC (proposed).** Describe these three things in one line each, using “none” where appropriate.

| Part of the measurement | What the plan states | Example for a cancellation check |
|---|---|---|
| Clock | Quantity, units, start/stop events and clock type. Distinguish elapsed time, simulated time and process CPU. | From cancellation request to worker acknowledgement. For a logical deadline, advance a fake clock and await completion of pending work. |
| I/O | Which writes, flushes, network calls or fixture setup are inside the interval, and which are part of the user promise. | Measure a storage flush separately. Include it in end-to-end latency if the caller must wait for durable data. |
| Load | Runner, concurrency, warm-up, sample count and the statistic the limit applies to. | Compare interleaved main/head samples on the same runner with the same workload. Set the repetitions and statistic before looking at results. |

An onRails retro reports simultaneous suites pushing one-second tests over their limit and failure counts on one commit ranging from 2 to 178 across several gate problems [c42]. The Go team's account of asynchronous testing pairs controlled time with waiting for background work to settle [c43]. Use that technique for a logical timeout. For a real latency promise, keep a controlled wall-time check at the user-visible boundary. A measurement that includes storage and scheduler time cannot, by itself, isolate agent execution time. [Crunch lessons, §5](../retros/2026-11-30-crunch-lessons.md) · [Testing Time](https://go.dev/blog/testing-time)

**Illustrative normal issue.** Suppose the issue promises that the update message distinguishes an unavailable version check from a successful check. A builder's pre-edit note could read, “The status command uses the version lookup. On lookup failure, the command must say it couldn't check. On an equal-version result it must still say the installation is current. I'll stub the lookup in the existing command test and assert each visible message. Adding retries is outside this change.” A reviewer who sees the failure path print “current” has a claim counterexample even if main does the same. A request for an automatic retry goes to a follow-up. If an existing success path disappears on the head, that is a regression even if the note missed it. These are hypothetical outcomes.

### At review

**Proposed normal-lane rule for `pr-review`.** Resolve mandatory stops first, including critical findings and any failed required guard [c01, c05]. Review the whole diff against the trusted build-start issue and the checks at the exact head. Batch every supported finding into one verdict. For each ordinary `must fix`, record the category, the affected file/line or missing AC ID, expected versus actual behavior, and the evidence in the table. A reasoned trace is sufficient where it establishes the consequence. A hunch is a prompt to investigate.

| Blocker category from #1177 [c10] | Minimum evidence I would require |
|---|---|
| Regression | Same input on current main and exact head, both revisions identified. Include how each revision handles invalid input when relevant. Show what got worse and why the issue did not request it. A pre-existing flaw that gets worse qualifies. |
| Bypass of the change's claim | Cite the trusted title, AC or other explicit requirement and one reachable counterexample on head. A new feature can fail its promise on both main and head. |
| AC without a real test | Identify the `auto` AC, the missing test or the assertion that would pass with the promised behavior broken. An `agent` AC uses its prescribed observation and evidence. |
| Weakened test | Treat a raised time or CPU limit as weakening. Show one value that used to fail and now passes. Require an explicit change to the promised budget in the trusted issue, or restore equivalent coverage of the original promise. Current weakening review already calls out raised budgets [c34]. |
| Broken check | Name the required check, the exact head and the observed failure. Establish the cause before attributing an infrastructure failure to the patch. The merge gate still needs a valid pass under its existing rules. |

**Disposition and severity.** Keep the existing `must fix` and `nice to have` verdict vocabulary [c05]. Severity describes the impact on callers. A blocker category establishes *why this PR must fix it*. An inherited, equally bad issue outside the claim can merit a high-priority linked follow-up. A low-impact failure of an explicit AC can still block. File or link an existing issue for each actionable follow-up. A personal preference between two sound implementations warrants no ticket. Mandatory stops always take their own route.

**Change to #1177's acceptance.** Validate each finding in the posted verdict, on the path the coordinator consumes. The current `categories` field is an optional list of checklist headings beside aggregate counts [c11]. One category on a two-blocker verdict could conceal an uncategorized second finding. Exercise a positive verdict with two categorized and evidenced blockers, a negative one with only the second missing its category or evidence, and a pass with follow-ups only. Accept a separately identified mandatory stop without forcing it into one of the five categories. Preserve old records for historical reads. A malformed verdict goes to the reviewer for correction and costs zero builder rounds. The structural check protects the format. The reviewer verifies the evidence and holds any actual blocker while correcting the record.

**Who pays for a failed check (proposed coordinator rule).** Before *every* fix dispatch, consult a baseline for the failure that triggered it. A fresh full main suite for every fix is unnecessary. Reuse the reviewed baseline or a paired result only when it establishes the same failure under the current main SHA, runner, check version, fixture, inputs, dependency graph and load regime. If evidence is stale or the cause ambiguous, rerun the smallest discriminating check on clean main and on the exact head under those conditions. Record both SHAs, command, signature (assertion, symptom and occurrence count) and results. A common test name, a docs-only diff or an identical lockfile alone is insufficient. In the kit, the trusted gate already consumes a baseline keyed by test path and full name and consumes a matching entry once. The review helper that runs head AC tests on base answers a different question. Use the actual gate for inherited-suite attribution [c34, c44]. [Kit gate](../../.agents/skills/coordinate/scripts/gate-tests.mjs) · [PR review, step 1](../../.agents/skills/pr-review/SKILL.md)

| Result on the matched runner | Builder round and next action |
|---|---|
| Head introduces a failure, makes it worse, or still breaks an explicit promise of this PR | Return the evidenced in-scope findings together. Charge one rejection/fix dispatch for this head. A pre-existing defect that the issue explicitly promises to fix still blocks. |
| Both fail the same way, with no worsening and no broken PR promise | Charge zero to this PR. Link or open a main/fixture repair and attach both results. An inherited failure cannot authorize a merge. Only the existing gate policy can produce a valid exact-head pass. |
| Mixed causes | Isolate each failure. Charge once for the verified PR-caused part. Send the inherited part to its own repair. |
| Flaky, runner denied, or comparison inconclusive | Charge zero pending diagnosis. Use a bounded paired rerun on the designated eligible runner, record variability and hand unresolved infrastructure to the coordinator. Hold the required check. Preserve previous charges and track blocked time separately so this cannot become an unlimited fix loop. |

**Later rounds and the cap.** Check the prior findings against the new head, check the fix and its effects on callers, and accept a newly discovered blocker if it meets the same standard. Identify whether it was introduced by the fix or missed on the first pass. Route other new ideas to linked issues. The present cap counts two rejected rounds, or three at complexity 6–7. Full adds one fresh escalated round only when a step remains, then splits or hands off the indivisible checklist. Security splits follow the independent-entry-point rule [c06]. Preserve those limits and the exact-head verdict. The cap never turns an unresolved defect into approval. [Coordinator, step 6](../../.agents/skills/coordinate/SKILL.md)

### How to tell whether this helped

**Proposed pilot.** Start with the changed #1177 on normal PRs. Collect complete verdicts and record actual review events separately from charged fixes and carried approvals. Apply the same baseline-attribution policy to both groups before comparing plans. Then alternate comparable normal issues between that rule alone and the same rule plus the pre-edit plan and diff check. Assign by original issue before building. Keep its rebuilds and split children in the same group. Match or report complexity, patch size, builder/reviewer model and effort. Use the next 20 normal issues as an initial diagnostic window and repeat if the groups are too small. This is a proposed operational test, not a powered experiment.

| Question | What to count |
|---|---|
| Did discovery move earlier? | For each confirmed in-scope failure, record its first appearance in the pre-edit note, builder's diff check, independent review or after merge. Give both numerator and denominator. A predicted case alone is not a confirmed defect. |
| Did work actually fall? | Median normal review rounds per PR, cap parks per reviewed normal PR, repeat parks per original issue, and total builder + reviewer + planning minutes across all descendants. Show unresolved issues alongside merged ones. |
| Did review become more precise? | Have an independent reader audit a sample of rejected *and approved* heads against the frozen scope. Report supported blockers / audited blockers, missed in-scope defects, and actionable follow-ups promoted or later reopened as defects. Track reverts and confirmed escapes for 30 days after merge. Report missing records. |

**Isolate the value of reviewing the plan.** Once baseline attribution is in both arms, assign comparable eligible issues at random to plan alone or plan plus one low-effort review. Both receive the same independent code review. For each suggested plan change, record whether it changed a test or implementation, whether an independent reader confirmed the risk, and when the control arm discovers analogous failures. Count plan review, false-alarm triage, builder fixes, gate runs, reviews and descendants through merge, split or park. Record actor-minutes, elapsed time and model cost separately. The break-even condition in minutes is *mean downstream minutes avoided per assigned issue > mean added plan-review and triage minutes*. For illustration, a three-minute review per issue must prevent more than one 15-minute rework episode per five issues, at equal miss rates. Publish the denominators, severity of misses and uncertainty. Expand only if total cost falls with comparable or better detection.

**Reviewer benchmark (proposed).** Keep a private answer key and a held-out set of paired synthetic patches. Use the same plausible issue and clean base for an intact patch and for a patch with a verified, reachable mutation. Examples include an off-by-one at the deadline, a missing cleanup on retry and an assertion loosened by one unit. Verify each seed with a reference test, exclude equivalent or unreachable mutants and mix in clean and inherited-failure controls. Run the existing checklist and each eligible reviewer separately on the same heads in randomized order. Hide the answer key, seed count, subsequent fix and other reviews. Fix the prompt, context, tools and budget. Repeat in fresh sessions for each exact model, effort and tool version, recording elapsed time and cost. Keep a managed reviewer's undisclosed model or effort marked unknown.

| For each tool × model × effort | Scoring rule |
|---|---|
| Seed recall | Distinct verified seeds found / all eligible seeds. A match needs the faulty behavior and a reachable consequence. Count a seed once per run. |
| Blocker precision and false positives | Blindly adjudicate every distinct proposed blocker against the diff and frozen scope. Precision = supported blockers / all proposed blockers. Credit a newly discovered real in-scope bug. Count unsupported claims and out-of-scope claims promoted to blockers as false blockers, with separate counts. With zero proposed blockers precision is undefined. |
| Noise and incremental yield | Count duplicate comments, style-only remarks, valid nonblocking follow-ups, false blockers per clean patch, and fraction of clean controls falsely blocked. Report adjudication minutes and confirmed blockers found only by the candidate, as well as checklist-only catches. Audit unexpected genuine defects on clean controls. |

The six-seed report [c33] gives sample recall of 6/6. Precision requires the other findings, and the model and effort were not supplied. As an external example, MacroscopeBench reports 89.8% precision and 74.5% known-bug recall for GPT-6.2 Astra at medium effort, versus 90.0% and 77.4% at high effort. Its subset contained 144 bug-introducing commits and 51 controls, with three runs per model and separate model judges for recall and validity [c45]. GitHub's ReviewBench also adjudicates unmatched findings so a newly found defect can receive credit [c46]. Neither result calibrates a blocker on this loop. Report TP, FP and FN counts, variability across runs and uncertainty across patches for each setting. Use the paired results to choose the least costly setting that preserves required defect coverage and stays within the pilot's declared tolerance for false blocks. [MacroscopeBench method and model table](https://macroscope.com/blog/macroscopebench) · [ReviewBench methodology](https://blog.github.com/ai-and-ml/github-copilot/reviewbench-an-open-benchmark-for-ai-code-review/)

**What would change my answer.** Use #1177's zero-park and median-at-most-two targets as signals [c10]. If rounds fall while audited misses or serious escapes rise, revise the review rule before extending it. If planned builds cost more without moving confirmed failures earlier, shorten or drop the normal-lane plan. If the targeted trial reduces late defects and total work, extend the plan challenge to the next risk group. If it adds comments without changing outcomes, keep the builder plan and independent code review. Compare self-review tools only if a local option beats running the planned checks at comparable cost.

## Fact-check

**Status · current.** A fresh Claude Code session on `claude-opus-5-5`, a different model from the author, checked all 48 claims on 2026-12-01. 41 were confirmed, 7 corrected and none removed outright; the unsupported half of c41 was withdrawn. Findings and dispositions are in [fact-check.csv](plan-and-review/fact-check.csv); correction rows c49–c55 sit in the claim register.

- **Recounted.** The verdict census was rerun from `3ca89785` with the manifest's method. All 296 result rows match. The other project's ten attempt rows sum to 29 and the derived shares hold.
- **Repo and inputs.** Skill rules, the record schema, carry and the gate match `3ca89785`. The #1177 snapshot hash matches. The #1179 snapshot hashes match the PR's first commit (`2aea3577`), not the merged retro (`b4b3e19f`). The six parks and the zero gathered reviews are the same in both. The merged retro calls the November 30 ruling “related” rather than “the same”, as this dossier already did. It also corrects the `~/.onrails` access finding: the snapshot said the machine report still showed the access failure, and the merged retro says access was not checked, because no machine report was saved for that run. The merged JSON drops one placeholder action row. None of these changes touches a claim here.
- **Corrected.** Jiang et al.'s few-shot figure is in Table 1 only. The human-feedback self-repair study used APPS only. Google's guidance says avoid piecemeal responses. The OpenCodeReview result names its model and F1. Entelligence never says unmatched reports can be valid, and ranks its own product first. The Fireworks advisor is Claude Opus 4.8. The JPL staff-hours-to-fix finding could not be found in a readable source and was removed.
- **Links.** The Codex CLI and ReviewBench pages moved; the dossier links their new locations.
- **Privacy.** The other project appears only as “another project on the same loop”, with aggregate counts.
- **Recommendation.** Unchanged. None of the corrections touches the census, the attempt tally or #1177, which carry it, and the removed JPL point argued for nothing the recommendation relies on.

## Provenance

[Role record](plan-and-review/provenance.json) · [Original brief](plan-and-review/briefs/author.md) · [Second-pass brief](plan-and-review/briefs/author-pass-2.md) · [Starting hypotheses](plan-and-review/hypotheses.md)
