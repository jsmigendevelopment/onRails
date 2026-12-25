---
name: issues
description: Use when turning a plan, feedback or a bug into issues or tickets ("file a bug").
---

# Issues: the contract between the plan and every agent after it

Read [the planning checklist](../pyramid/scripts/CHECKLIST.md) when drafting the roadmap. Send the named warnings in `returnToCTO` to the planner for the indicated step. They never pause builds or merges. In plan JSON, give each milestone a numeric `stage`, put references in `evidence` under checklist IDs, and put one-line reasons under stage numbers in `skippedStages`. In Markdown use a Stage column and lines such as `Evidence grill: decision 12` or `Skip stage 4: command line only`. A mention shows intent. Verify the result separately.

Plan milestones in build order. Name the usable action or release and start its outcome with “When this is done, Jay can …”. Map each goal to a milestone with real work. Slice by what a person does end to end, such as watching a video or buying access. Public, studio, admin, a repository or an API alone cannot be a slice. Start each milestone with “Tracer bullet: ” on the thinnest real issue through the system. Widen that path in later issues. Check the pyramid and pass 4 before filing.

A builder knows only what the issue says, plus `AGENTS.md` and `docs/design.md`. Whatever the issue leaves unsaid, the builder will guess.

Write issues from the CTO's plan (`docs/pyramid.md`, `docs/design.md`) as `routing`'s CTO role: `node .agents/skills/routing/scripts/roles.mjs cto` prints its model and effort, and the profile wins. Below Full, ask before the strongest tier when `roles.mjs cto` prints it (see `routing`), unless the profile sets `ask_before_strongest = false`. A yes covers every CTO job in the session, so the yes given for the pyramid plan covers this too. The design decisions are already made, so don't redesign here. If the plan has a gap, it's a ⏳ decision: write the issues you can, and use the `ask` skill for the gap. A gap in the MVP core is a 🛑 blocker.

**On Full automation,** the CTO decides every gap instead: a plan gap, an MVP-core gap, a `[NEEDS CLARIFICATION]` marker and a consistency-check gap. Record each as "AI pick, not reviewed" in `docs/decisions.md`, write the issue, and list them in one ℹ️ FYI.

**Planning a new app, a refactor or a big feature?** Plan it in passes first, with a script check between each: `references/planning-passes.md`. Then file each task as below.

**Hands-on** automation: write the issues and stop. Don't add `status:ready` unless the person asks. They pick what gets built. On Full this level never applies: every issue gets `status:ready` and a priority.

## Steps

1. **The current pass only.** One milestone per pass in `docs/pyramid.md` (or per feature, for a project that's already built). Write detailed issues for the pass marked `building`, or the next pass during its gate's re-plan. Asked for issues for a later pass? Refuse: it stays an outline until its gate has run (the pass gate in `.agents/docs/pyramid/references/pass-gate.md`). Offer the gate if the current pass is done.
2. **Check the plan first:** `node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md`. It prints errors? Write no issues from that plan. Say what it found and send the plan back to the pyramid guide (`.agents/docs/pyramid/README.md`) to cut again. The one error to pass over is "no steps table", on a plan made before steps.
3. **One issue per step:** each row of the steps table in `docs/pyramid.md`. Copy its try line into the issue's "Try it" section, word for word. Start the issue's `Size:` line with the step's Lines cell, then add the files or modules. A step that needs more than one issue is two steps: send it back to the pyramid guide (`.agents/docs/pyramid/README.md`) to cut. No steps table (a plan from before steps)? One issue per slice. Aim for about 400 changed lines, and split at 1,000 or more, as step 6 says.
4. **Fill in every field** of `.github/ISSUE_TEMPLATE/slice.md` (copy it from this skill's `templates/` if it's missing).
5. **Acceptance checks.** Write each one as `AC-<issue>-<n>: WHEN <situation> THEN <result>`, numbered from 1, one result each. The test that proves it carries the ID in its title. No number until the issue exists? Create it, then add the IDs with `gh issue edit`.
   - Write an explicit out-of-scope line. Run `node .agents/skills/issues/scripts/check-issue-readiness.mjs <body-file>` on the issue body before setting `status:ready`. **Done when** it passes.
   - **From `/idea`, `/join` or a big feature?** The body has a `## Decisions` section: each decision the issue rests on, one line each, with its source (`docs/<path>`, `library:<path>` or the `dossier:` line), as the template shows. **No `status:ready` until the check passes** (#1522). A decision that isn't made yet goes to `research`, or to the person through `ask`, after a lookup: `node .agents/skills/research/scripts/research-lookup.mjs "<question>" --role issues`. A hit (exit 0) is its source. Once it's made, write its source in and run the check again.
   - **Research digest:** an issue that rests on a line in `docs/research-digest.md` cites it in `## Decisions` as `docs/research-digest.md` plus the line's date (#2382).
   - **Proof:** each `auto` check ends with a `Proof —` line: the test or fixture that proves it, then `catches:` and the wrong build it would catch. The readiness check warns when a `Proof —` line is missing, IDs skip, or a result is only "existing tests pass". A repeated ID fails it, and so does an `auto` check with no `catches:` note (#2318).
   - **Keeps working:** one `Keeps working: <caller>` line names one existing caller, command or screen that must still work after the change. The builder tries it first when it looks for a counterexample. No such line fails the readiness check (#2318).
   - **`auto`:** becomes an automated test that the local gate runs on every pull request (`coordinate` step 6.1). Most checks should be `auto`.
   - **`agent`:** needs judgement (layout, flow, copy). A fresh `qa` agent checks it on the preview before merge. Write the steps to click and what you should see.
   - **A number, an estimate, a price or a formula changes?** It gets an `auto` check with real expected values for several inputs, not only an `agent` check: `AC-9-2: WHEN the length is 2 minutes THEN the estimate says 2 min`.
   - For anything a signed-in user owns, add one check that **a signed-out visitor and a second user can't read or delete it.**
   - **Unsure what the person wants?** Write `[NEEDS CLARIFICATION: <question>]` where the gap is, and ask it through `ask`. A marker blocks `status:ready`. Answered? Replace the marker with the answer.
6. **Complexity and size.** Write `Complexity: <1–10> · <one-line reason>`. Score the hardest part, not the line count. **Aim for 4 or under.** At 5 to 7, the reason says why it can't be cut thinner. **Above 7, split it** before it's ready. Scoring one? `references/sizing.md` has the score bands.

   **Security issues:** split at independent entry points (such as download-then-run and decode-then-run). Keep one issue per entry point across files and sizes. For one entry point, explain any score above 7 in the complexity reason and use the size exception below if the estimate reaches 1,000 lines. These exceptions allow the issue to be ready.

   **Size.** Write `Size: <estimate> lines · <files or modules>`: the changed lines its pull request will have, not counting generated files, lockfiles and test fixtures. Review sends big pull requests back far more often, so aim for about 400. Plan each step to 700 changed lines or fewer: 1,000 is the hard cap, and builds run over their estimate. The check warns over 700. Write one total, tests included. Write your estimate, not the limit. An estimate of 1,000 or more is split into child issues before it's ready, each with its own Size line. The parent's Size line becomes `Size: split into #<child>, #<child>`, naming children that are still open, never itself. The parent never gets `status:ready` and is never built: it closes when its last child merges. In `docs/issues/`, the parent's file says `Status: blocked` until its last child is `done`. Only a change that can't be split, like a mechanical rename, stays whole, with `Size: exception: <reason>`: a real reason, never "none" or "n/a", and never next to a split.

   **Loop core.** An issue whose Modules line names a loop-core path aims for about 200 and is split at 500 or more. The check keeps the list (`LOOP_CORE`) and names the path. Docs-only and skill-text-only issues keep 400 and 1,000 (decision 1265-1).

   **Check:** `node .agents/skills/issues/scripts/check-issue-size.mjs docs/issues/*.md`, or `--github` with the issue list on stdin (`references/consistency.md`, item 12). It refused a line? Load `references/sizing.md`, fix the line or split the issue, and run it again.
7. **Risk flags and lane.** Tick every flag that applies, then set the lane:
   - **tiny:** copy, styling or config with no logic. Build, local gate, review, merge.
   - **normal:** anything else. Build, local gate, review, `qa` on the preview, merge.
   - **risky:** any flag ticked. Normal, plus `pr-security`, plus the human gate in `docs/stack.md` (none on Full).
   - **Risky lane:** write a threat list with the covered inputs and attack classes, the stance (fail-closed or tripwire, #905), explicit exclusions, and a test set of known attacks that must fail. Done when the list is on the issue, before it is ready or a builder starts.
   - **Who merges:** after the lane, write `merged by: agents` or `merged by: the person`. Take it from the "Automation level" switches in `docs/stack.md`, and the risk dial. Below Full, the more careful one wins. On Full it's always `merged by: agents`: the dial adds reviews there, never the person (#103).
8. **Labels.** Create any that are missing first (`gh label create "<name>" --force`):
   - `priority:p0` to `priority:p3`;
   - `pass:<n>`, one per pass in the outline;
   - `slice:core`, `slice:support`;
   - `gate`, on an issue from a pass gate's audit, cleanup pick or feedback about what's built. The loop builds these while the gate runs;
   - `lane:tiny`, `lane:normal`, `lane:risky`;
   - `status:ready` once nothing blocks it: no `[NEEDS CLARIFICATION]` left, complexity 7 or under, a size under 1,000 or an exception, and a complete threat list for the risky lane. Apply the single-entry-point exceptions in step 6;
   - `status:in-progress` and `needs-human`, which `coordinate` sets later;
   - `blocker`, added next to `needs-human` when nothing can move until the person answers (see `ask`);
   - `human-approved`, below Full only, which only the person adds, to a pull request that changes the agents' rules. On Full the label doesn't exist: never ask for it (`automation`'s `references/full.md`);
   - `no-issue`, the only way a pull request skips the issue link. Dependabot gets it.
9. **Dependencies both ways:** "Blocks start: #N" or "Blocks merge: #N" here (what it waits on), and a "Related" link on #N. Start code as soon as its code dependencies merge. Give each live, device or host proof its own final issue marked `Kind: proof-only`. Nothing waits on it. Keep the code for running the test in a build issue.
10. **Modules touched,** and whether the issue is **decoupled.** That's how `coordinate` knows what can run in parallel.
   - **Write it as `- **Modules:** <path>, <path>`,** one comma-separated list of every file or folder any slice writes (and its second writer; see `Fence:`), as precise as you can: `.agents/skills/qa/SKILL.md`, not `.agents/skills`. No Modules line means "unknown", and an unknown issue builds alone. In the kit's own repo, name the skill folders and `cli/` files; "synced copies" may end the line and counts as no module. Next to the line, add one `mod:<path>` label per path when you file the issue (under 50 characters: drop a leading `.agents/skills/`), so `overlap.mjs` can read the modules without the body (#1234).
   - **A slice that creates a module:** write "Copy `<the nearest existing module>`" in the goal.
11. **Skills line:** `build`, plus at most two more, named exactly. A skill named in the issue gets loaded. One that's only installed may not be. Pick the know-how the work needs:
   - `stack-<name>` for the project's stack;
   - `dependencies` when adding a library.

   **Docs line:** use the [reference index](../../docs/README.md) to add a comma-separated `Docs:` line when the work needs a reference. Use `a11y` for screens or forms, `web-security` for endpoints or user input, `web-performance` for heavy pages, `seo` for public pages, `writing-for-people` for reader-facing writing, and `figures` for explanatory drawings. The readiness check validates every doc name.
12. **Recipes line:** when the work needs one of the kit's default libraries, name its recipe on a `Recipes:` line, so the builder loads it. `references/recipes.md` maps each library to its recipe. They don't count toward the three skills. The first issue that needs one also installs it (add `dependencies` to its `Skills:` line); nothing is installed before that.
13. **Consistency check,** after the issues for a pass or a re-plan are written. Start a fresh agent with "Read `.agents/skills/issues/references/consistency.md` and check pass <N>." It reads, reports and changes nothing. Then act on each gap: a slip in an issue you wrote gets fixed there; anything missing becomes a new issue; anything that needs a call goes to the person through `ask`. **Done when** the report is clean, or every gap is an issue or a question.

## References

| File | Load when |
|---|---|
| `references/sizing.md` | Step 6: scoring an issue's complexity, or correcting a Size line the check refused. |
| `references/recipes.md` | Step 12: the work needs one of the kit's default libraries. |
| `references/consistency.md` | Step 13: you are the fresh checker. |
| `references/local-issues.md` | No GitHub remote: issues are files. |
| `references/planning-passes.md` | Planning a new app, a refactor or a big feature, before any issue is written. |

## Every change has an issue

One issue, one branch (`feat/<n>-short-name` or `fix/<n>-short-name`), one pull request that says `Closes #<n>`. Work someone asks for without an issue gets one first. On a stack with `pnpm pr:rules` (the web pack), that script fails a pull request with no link unless it has `no-issue`. The local gate (`coordinate` step 6.1) checks the same rules on every stack with the kit's `pr-rules.mjs`, run from main. Why: `guide/app-conventions.md` in the kit.

## No GitHub yet?

No GitHub remote? Issues are files: load `references/local-issues.md` first.

## From feedback or bugs

One issue per point, in the person's words: "what I saw, what I want." For a bug: the steps, what was expected, what happened, a screenshot, and the PR that caused it if known. Its "Try it" line is how the person will see the fix. Tag it with the current pass. From a pass gate, tag it with the next pass and label it `gate`. A new idea is not an issue yet: add a row to `docs/features.md`, and the next re-plan places it.

**A one-way door changed after the build started** (the data model, auth and access, hosting and the database, money and time, the module boundaries), from any skill, after either kind of grill: write one issue titled "Re-plan: <door>", never a quiet edit. Its body opens with **Cost to change:** what undoing it takes now (the review's "Cost to change later" line if there is one, plus the modules, data and merged issues built on it), then the picks that move. On Recommended and Hands-on, label it `needs-human` and confirm the cost through `ask`. On Full, an agent's own change gets an ℹ️ FYI and goes ahead; the person's change is their answer, so it goes ahead too. Deleting or migrating real data is a 🛑 blocker on every level.
