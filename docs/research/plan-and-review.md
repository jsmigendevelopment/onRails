# Finding edge cases before implementation and deciding what blocks a PR

**Draft · 2026-12-01 · Re-check 2027-03-01**

## The question

What should a fresh builder do before the first edit, and what evidence should an independent reviewer require before sending a patch back?

**Success criterion (proposed).** Move discovery of in-scope failures earlier, reduce repeat review and split work, and preserve detection of real defects. Include the builder's time when comparing costs.

**Constraints.** Full automation, one independent code review per PR in this repository, local checks on the exact head, and longstanding mandatory stops [c01, c05]. The coordinator freezes the issue's acceptance checks and exclusions at build start [c04]. The owner describes most builders as Codex [c13]. The kit has no tracked `docs/vision.md` at the studied revision [c24]. [Project stack](../stack.md) · [Owner's brief](plan-and-review/briefs/author.md)

## Summary

**Proposed choice · medium confidence.** Have the builder publish a short pre-mortem after reading the relevant code and before changing it. Require one concrete way to check each in-scope failure. Give normal-lane reviewers five evidence-backed reasons to block. I would try these two changes before assigning a separate planner to every issue.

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

## Options compared

The trade-offs and relative costs below are my judgments. The studies measured different tasks and outcomes.

| Design | Where it helps | Cost or failure mode | Proposed use |
|---|---|---|---|
| A. Builder plans after inspecting the code | The person who will write the patch can trace its callers, find a failure and choose a test before the first edit. | A short issue comment and some reading. A template can reward filling boxes. | Default. Size the plan to the change. |
| B. Another agent plans or reviews the plan | A second reader can identify an assumption the builder shares with the issue writer. | Another model call and handoff. A planner briefed before anyone opens the code may prescribe the wrong change. | Try one read-only challenge on repeat builds with a specific unresolved question. |
| C. Builder reviews its own diff before the PR | A real patch makes it possible to run the example and inspect the assertion. | Too late to influence the first edit. An extra model pass can repeat the builder's assumptions. | Reuse A's checks before opening the PR. A local model review is optional. |
| D. Calibrate the independent reviewer | Sets a common bar for rejection and gives valid discoveries outside scope somewhere to go. | Reviewer must supply evidence and link follow-ups. An overly narrow rule could hide a new regression. | Pair with A. Allow a demonstrated regression even when nobody predicted it. |
| E. Keep only the present cap and split | Bounds the work on one PR and can produce two genuinely smaller changes. | Repeat builds can pay the same review cost on the original issue [c07, c09]. | Keep as a backstop. |

## Evidence and limits

**A · Builder planning.** Jiang et al. report HumanEval first-attempt pass rates of 48.1% for direct generation, 52.6% for their few-shot baseline and 60.3% for planning followed by generation [c14]. A repository study found that a standard navigate–reproduce–patch–validate sequence helped issue resolution, while adding some seemingly sensible phases hurt [c17]. Another SWE-bench Verified study switched planning on and off in the same harness. Success rose 11.6 percentage points with the 30B model and fell 2.0 points with the 550B model, whose mean cost also fell about 30% [c16]. **Inference.** Give the builder a specific question about its patch. Extra planning text has no demonstrated return here. [Jiang et al., Tables 1–2](https://arxiv.org/pdf/2303.06689v5) · [Plan compliance study](https://arxiv.org/html/2604.12147v1) · [Harness ablation, Fig. 6](https://arxiv.org/html/2609.20804v1)

**B · Separate planning.** The PAUSE preprint comes closest to the owner's timing question. A Qwen3-coder executor first investigated a repository. At the first proposed source edit, a separate planner received that investigation and supplied one plan. In the SWE-agent comparison, 325 of 500 Verified tasks were resolved, up from 251 with the unmodified executor. The executor budget was matched and planner inference was additional [c15]. Agentless resolved 96 of 300 *Lite* tasks with a fixed pipeline for locating code, proposing repairs and validating candidates with tests [c18]. **Inference.** A second opinion after exploration is a credible alternative on hard repairs. These studies use different benchmarks, models and budgets. Neither compares two onRails builders or measures review rounds. [PAUSE, Table 3](https://arxiv.org/html/2610.29870v1) · [Agentless, Table 1](https://arxiv.org/pdf/2407.01489)

**C · Self-review.** Chen et al. report GPT-4 MBPP accuracy of 72.8% at baseline, 76.0% with simple feedback in their no-execution experiment, and 80.6% with unit-test feedback [c19]. Olausson et al. compared self-repair with using the same budget for new samples. Gains varied and sometimes disappeared. In their small human-feedback experiment, the fraction of repaired programs passing tests rose from 33.3% to 52.6% when humans supplied explanations [c20]. The local retros describe self-checks finding both new regressions and an older defect filed separately [c12]. **Inference.** Use a failing assertion, comparison with main, or worked input to evaluate a suspicion. A builder's own assurance has little value to the independent reviewer. [Chen et al., Tables 2c and 3b](https://arxiv.org/pdf/2304.05128) · [Olausson et al.](https://arxiv.org/pdf/2306.09896) · [Crunch lessons 2–3](../retros/2026-11-30-crunch-lessons.md)

**C/D · Pipeline practice.** Anthropic documents `/code-review low` as a way to focus a local Claude Code review on higher-confidence findings. In the terminal it uses a forked agent and consumes session usage [c22]. Anthropic recommends a separate evaluator where criteria are clear and iteration measurably helps [c23]. **Inference.** Offer the local command when a builder already has Claude. A Codex builder can inspect its diff and run the same check in its own session. Either result is advisory. [Local Claude Code review](https://code.claude.com/docs/en/code-review-local) · [Anthropic's workflow guidance](https://www.anthropic.com/research/building-effective-agents)

**D · Reviewer calibration.** Google's human guidance asks reviewers to batch feedback, accept an equally sound choice and distinguish informational comments from requests for a change [c21]. An automated review preprint illustrates the measurement problem. Across 200 PRs its best combined-score configuration matched reference comments with 33.9% precision and 20.0% recall, using a model judge [c25]. Unmatched comments are not necessarily invalid. **Inference.** Fewer comments or faster approval alone cannot establish better review. Sample both rejections and approvals against the actual diff and issue. [Software Engineering at Google, ch. 9](https://abseil.io/resources/swe-book/html/ch09.html) · [OpenCodeReview, §4 and Table 3](https://arxiv.org/html/2608.09290v1)

**Evidence gap.** This is desk research. Paper results are author-reported benchmark results. The source register records the sections skimmed and the local documents read in full. I ran no agent or PR experiment. There is no estimate in this dossier of the effect of A, B, C or D on this loop's escaped defects, cap rate or total time. [Coverage matrix](plan-and-review/coverage.md) · [Claim register](plan-and-review/claims.csv)

## Recommendation

**Proposed changes, pending fact-check.** Keep one issue, one builder and one independent reviewer. Put the two new instructions where those agents already work. I would **change #1177 and build it first** as a review-only issue. Keep its five categories, two acceptance checks and targets [c10]. Strengthen its evidence and validation requirements below. Put the issue-writing and builder changes in a separate, linked issue so their effect can be evaluated independently.

### Before implementation

1. **`issues`, steps 5 and 7.** When writing the issue, state which existing behavior a caller relies on and which boundary matters for this change. Put a known, in-scope negative example directly in a WHEN/THEN acceptance check. If it is already there, reference its ID. Keep the exclusion explicit. For a tiny copy change, an existing check for the affected text and surface can suffice. For risky work, the existing threat list, stance, exclusions and known tests supply this information [c02]. Give the builder the problem and expected result, leaving the implementation open.
2. **`build`, between steps 4 and 5.** Read the nearest implementation, callers and tests, including the fixture or existing data shape they support. Before generating files or editing a test or implementation, post a separate dated comment on the issue (in local mode, its comments section). A credentialless builder hands the note to the coordinator to record. Identify the public entry point and intended change. For each plausible failure, write the trigger, expected observable behavior, AC or existing contract, and the check that could disprove the implementation. Consider old inputs, absent values, repeated operations and partial failure only where the code path makes them relevant. Record an exclusion or open question when one matters. A tiny change can take one line. A risky change refers to its existing threat list and adds only new observations.
3. **Treat the comment as working notes.** Post it separately from the build-start claim. Reviewers derive obligations from the trusted issue revision and the diff [c04]. The builder proceeds after posting, without an approval round. If it exposes a genuine product decision, use the existing scope and automation rules. If implementation reveals another failure, append the case and what exposed it. Do not silently redefine the promise to fit the patch.
4. **`build`, before step 12.** Review the actual diff once against the planned cases and the changed call paths. For a new behavior, see the relevant assertion fail for the intended reason and pass on the patch. For preserved behavior, compare the same example on main and head. Reuse existing coverage where it proves the case. Record the result, fix confirmed in-scope defects, and rerun the affected checks after a fix. Retain the full risky-lane self-check. Neither a general-purpose model critique nor a clean builder checklist grants approval.

**Illustrative normal issue.** Suppose the issue promises that the update message distinguishes an unavailable version check from a successful check. A builder's pre-edit note could read, “The status command uses the version lookup. On lookup failure, the command must say it couldn't check. On an equal-version result it must still say the installation is current. I'll stub the lookup in the existing command test and assert each visible message. Adding retries is outside this change.” A reviewer who sees the failure path print “current” has a claim counterexample even if main does the same. A request for an automatic retry goes to a follow-up. If an existing success path disappears on the head, that is a regression even if the note missed it. These are hypothetical outcomes.

### At review

**Proposed normal-lane rule for `pr-review`.** Resolve mandatory stops first, including critical findings and any failed required guard [c01, c05]. Review the whole diff against the trusted build-start issue and the checks at the exact head. Batch every supported finding into one verdict. For each ordinary `must fix`, record the category, the affected file/line or missing AC ID, expected versus actual behavior, and the evidence in the table. A reasoned trace is sufficient where it establishes the consequence. A hunch is a prompt to investigate.

| Blocker category from #1177 [c10] | Minimum evidence I would require |
|---|---|
| Regression | Same input on current main and exact head, both revisions identified. Include how each revision handles invalid input when relevant. Show what got worse and why the issue did not request it. A pre-existing flaw that gets worse qualifies. |
| Bypass of the change's claim | Cite the trusted title, AC or other explicit requirement and one reachable counterexample on head. A new feature can fail its promise on both main and head. |
| AC without a real test | Identify the `auto` AC, the missing test or the assertion that would pass with the promised behavior broken. An `agent` AC uses its prescribed observation and evidence. |
| Weakened test | Point to the earlier assertion, fixture or setup and show which previously caught behavior can now pass. |
| Broken check | Name the required check, the exact head and the observed failure. Establish the cause before attributing an infrastructure failure to the patch. The merge gate still needs a valid pass. |

**Disposition and severity.** Keep the existing `must fix` and `nice to have` verdict vocabulary [c05]. Severity describes the impact on callers. A blocker category establishes *why this PR must fix it*. An inherited, equally bad issue outside the claim can merit a high-priority linked follow-up. A low-impact failure of an explicit AC can still block. File or link an existing issue for each actionable follow-up. A personal preference between two sound implementations warrants no ticket. Mandatory stops always take their own route.

**Change to #1177's acceptance.** Validate each finding in the posted verdict, on the path the coordinator consumes. The current `categories` field is an optional list of checklist headings beside aggregate counts [c11]. One category on a two-blocker verdict could conceal an uncategorized second finding. Exercise a positive verdict with two categorized and evidenced blockers, a negative one with only the second missing its category or evidence, and a pass with follow-ups only. Accept a separately identified mandatory stop without forcing it into one of the five categories. Preserve old records for historical reads. A malformed verdict goes to the reviewer for correction and costs zero builder rounds. The structural check protects the format. The reviewer verifies the evidence and holds any actual blocker while correcting the record.

**Later rounds and the cap.** Check the prior findings against the new head, check the fix and its effects on callers, and accept a newly discovered blocker if it meets the same standard. Identify whether it was introduced by the fix or missed on the first pass. Route other new ideas to linked issues. The present cap counts two rejected rounds, or three at complexity 6–7. Full adds one fresh escalated round only when a step remains, then splits or hands off the indivisible checklist. Security splits follow the independent-entry-point rule [c06]. Preserve those limits and the exact-head verdict. The cap never turns an unresolved defect into approval. [Coordinator, step 6](../../.agents/skills/coordinate/SKILL.md)

### How to tell whether this helped

**Proposed pilot.** Start with the changed #1177 on normal PRs. Collect complete verdicts for a baseline with calibrated review alone. Then alternate comparable normal issues between that rule alone and the same rule plus the pre-edit plan and diff check. Assign by original issue before building. Keep its rebuilds and split children in the same group. Match or report complexity, patch size, builder/reviewer model and effort. Use the next 20 normal issues as an initial diagnostic window and repeat if the groups are too small. This is a proposed operational test, not a powered experiment.

| Question | What to count |
|---|---|
| Did discovery move earlier? | For each confirmed in-scope failure, record its first appearance in the pre-edit note, builder's diff check, independent review or after merge. Give both numerator and denominator. A predicted case alone is not a confirmed defect. |
| Did work actually fall? | Median normal review rounds per PR, cap parks per reviewed normal PR, repeat parks per original issue, and total builder + reviewer + planning minutes across all descendants. Show unresolved issues alongside merged ones. |
| Did review become more precise? | Have an independent reader audit a sample of rejected *and approved* heads against the frozen scope. Report supported blockers / audited blockers, missed in-scope defects, and actionable follow-ups promoted or later reopened as defects. Track reverts and confirmed escapes for 30 days after merge. Report missing records. |

**What would change my answer.** Use #1177's zero-park and median-at-most-two targets as signals [c10]. If rounds fall while audited misses or serious escapes rise, revise the review rule before extending it. If planned builds cost more without moving confirmed failures earlier, shorten or drop the normal-lane plan. If repeated builds still miss caller contracts despite complete plans, compare the builder's plan with one independent pre-edit challenge on those issues, at the same total budget. A consistent reduction in late defects and total work would justify extending B. Compare self-review tools only if a local option beats running the planned checks at comparable cost.

## Fact-check list

**Status · draft.** A fresh Claude Sonnet or Opus session should check every row of the claim register before the coordinator marks the dossier current.

- **c01–c13, c24.** Verify the six PRs against the two #1179 files, both repeat pairs, the zero review records, the two rulings, the exact cap exceptions and #1177's categories. Check the actual record schema as well as the skill text.
- **c14–c20.** Verify the table cells, models, datasets, denominators and baselines. In particular, PAUSE adds planner inference, MBPP is function generation, and a percentage-point difference is distinct from a relative gain.
- **c21–c23, c25.** Check Google's reviewer guidance, what the local Claude command promises, and how the review benchmark decides a match. Check that the suggested pilot, lane rules and examples are identified as proposals.

The independent checker records and dispositions findings in `fact-check.csv`. Its session, fixes and any change in recommendation belong here once the check has run.

## Provenance

[Role record](plan-and-review/provenance.json) · [Research brief](plan-and-review/briefs/author.md) · [Starting hypotheses](plan-and-review/hypotheses.md)
