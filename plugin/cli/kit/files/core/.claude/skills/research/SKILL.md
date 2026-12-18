---
name: research
description: Use when a crucial decision is uncertain and costly to undo ("we need to research this", "deep research", "dig into X", "is this even possible").
---

# Research: don't guess on the decisions that matter

AI tends to find *a* solution and run with it. For the few decisions that shape the whole app, research the options first.

**Started by the person in the live thread** (the thread they talk to, rule 17 in `AGENTS.md`)? Start a research thread in the background at once with the person's words, as the step 1 helper. Hand off before any lookup, including the repo index. Say so in one line, end the turn, and pass the recommendation on when it reports back.

**Your brief came from another thread?** Never hand your own job down again: do it yourself, and start a sub-agent only where a step below says to.

## When

Use it only when **all three** are true:
- the decision is **crucial**;
- nobody **knows** the best answer;
- it's **expensive to undo**.

Everything else gets three options with trade-offs and a recommendation, decided in the conversation.

## How

0. **Choose where it goes.** Run `node .agents/skills/research/scripts/research-library.mjs destination <project dir>` before any research writes. Run this even if your brief starts at step 2. The project profile's `[research] location` defaults to `repo`. On failure, give the person the **Setup step for you** and wait. On Full, send an ℹ️ FYI that says only that private research waits on a setup step in the personal profile, with no library name, and wait. Resume private research only after the command verifies the library. The setup message names the library: keep it out of FYIs, the board, project files, issues and the handoff to the CTO. The person sees it by running the same command. **Done when** the command returns `repo` or verifies a `private` library.
   - Before writing, run `node .agents/skills/research/scripts/research-path.mjs <project dir> [<library checkout>]`. Pass the prepared, verified writing worktree in private mode when it differs from `library_path`. Quote paths that contain spaces. Write only inside the returned folder. On failure, stop writes and share only this command's setup step, or the generic FYI above. Keep the earlier `destination` output local to library setup.
1. **Check what's known.** The background research helper runs all of step 1 for a request from the live thread. Start at step 2 only if your brief names exactly one question and says step 1 ran and found no `current` dossier for that question. Otherwise, run step 1 yourself.
   For example, “You're the step 2 research worker. How should the builder find failures before editing, and which findings should block a normal PR?” starts at step 1.
   List the questions, including ones implied by a broad request. If there is one question, keep the brief. If there are several, write one brief per question. Name the question in each brief. Keep the constraints that apply.
   - **Read the repo index in `repo` mode.** Check `docs/research/README.md` for each named question.
   - **Finish the lookups.** Check the person's research library for each named question if they have one. In `private` mode check only the verified library. Look up every named question before starting any step 2 research worker. Reuse each `current` dossier and finish that question here. In `private` mode, its handoff follows step 10. **Done when** each brief names one question and every lookup is complete before any step 2 research worker starts.
   - **Look up with the script.** Run `node .agents/skills/research/scripts/research-lookup.mjs "<question>" --task <id> --role research` for each question (`--packet <file>` in a cloud job). Exit 0 is a hit, 1 a confirmed miss, 2 a library that is unavailable or behind, 3 a possible lead, 5 a stale dossier. Each run writes the lookup receipt.
   - **Run each remaining brief on its own.** Only questions without a `current` dossier go to step 2. Tell each worker that step 1 ran and found no `current` dossier for its question. Each research worker runs steps 2 through 10 for one brief and makes its own commits. Write one dossier per question or link to the per-question parts from a parent dossier. Apply the dossier steps to each new part. **Done when** each question has a reused `current` dossier, a new checked dossier, or a new checked part linked from the parent.
2. **Run it in its own thread** on the strongest model at high effort (see `routing`). On Full, use the current model with no ask. In `private` mode, follow "Write directly to the library" in `references/library.md` before committing the brief or starting any helper. Commit its brief first: the question, the constraints from `docs/vision.md` and `docs/stack.md`, what "good" means for this app, and the KNOWN list: the output of `node .agents/skills/research/scripts/known.mjs <project dir>`, pasted as printed under its `## KNOWN` heading. Briefed as that thread? Step 2 is you. Commit the brief, do the research here and start no second research thread.
   - **No receipt, no research (#2068).** Before committing the brief, `node .agents/skills/research/scripts/research-lookup.mjs require --task <id>` must exit 0. It refuses a task with no lookup receipt, or one the library already answers.
   - In `private` mode use the library's resolved paths in steps 3–5 and its index, checks and pull request in steps 6–8. Leave the project's research files and index as they are. Go straight to step 10 after the library pull request.
   - Run `research-path.mjs` before saving the brief or starting a helper. Each writing worker runs it with the project root and, for private research, the verified worktree.
3. **Write the dossier** from the `idea` skill's `templates/research.md`. Include at least three options, a label for every claim, a recommendation with its confidence, and what would change the answer. Report only what's new against the brief's KNOWN list: leave out what it already holds, and name a KNOWN item only to say the research changes it. In `repo` mode write to `docs/research/<topic>.md` with its store in `docs/research/<topic>/` (`references/desk-research.md`). Use the folder from `research-path.mjs` for the dossier and store.
4. **Record provenance.** Use `docs/research/<topic>/provenance.json` in `repo` mode. Record the exact model ID, effort, harness, dates and brief for every role (`references/provenance.md`). Take the provenance path under the folder from `research-path.mjs`. Use `unknown` when the session doesn't show it. Never guess.
5. **Fact-check before anyone acts on it.** A fresh session, on another model if you have one, checks every claim and writes `fact-check.csv`. Each finding gets fixed, disputed or accepted, with a reason. Until then the dossier is `draft`. Run `research-path.mjs` before writing findings or fixes.
6. **Add its row to the index:** the question, the decision it fed, the date, the status, the re-check date and the author's model and effort. Rerun `research-path.mjs` before updating the returned folder's index. Use the manifest for a library row.
7. **Check it:** `node .agents/skills/research/scripts/check-research.mjs docs/research/`. Done when it passes.
8. **Commit with the trailers** `Research-Model: <exact ID>` and `Research-Effort: <effort or unknown>`, in the commit and the pull request.
9. **Capture it to the library.** Every run of this skill, every research on the strongest tier, and every "deep research", "research properly" or "dig into" is captured. A quick lookup (a version, a doc link) isn't. Follow `references/library.md`:
   - `[research] library` set in the personal profile (`~/.onrails/profile.toml`, never `docs/profile.toml`): check that the repo is private and refuse a public one, read its `research-library.json`, write the entry where it says, run its checks, and open a pull request. Don't ask.
   - No library and `offered = false`: offer once to make a private one. Record the answer, so you never offer again. On Full, don't offer: the next bullet skips this step.
   - **On Full automation, skip this step:** no offer, no capture, `offered` left unset. Step 10's FYI says the dossier wasn't saved to a library.

   Done when the library's checks pass and the pull request is open, or the refusal or the "no" is recorded.
10. **Bring back the recommendation.** The person decides below Full. In `repo` mode record the decision in `docs/decisions.md` with a link to the dossier.
11. **Refresh the app's digest** once the decision is made: add or update one line in `docs/research-digest.md` per decision or constraint the research set, as `- <date> · <decision or constraint> · <dossier or library link>`. Drop lines a newer one replaces. It stays at most 3 KB: `node .agents/skills/build/scripts/context.mjs` names a digest over it (#2382). Build and review read it.
   - **End with the line for the issue's `## Decisions` section.** In `repo` mode, with the folder from `research-path.mjs`: `- <the decision> · source: dossier:docs/research/<topic>.md`. In `private` mode the issue cites the project's own record instead: `- <the decision> · source: docs/decisions/<issue>-<n>.md`.
   - **In `private` mode, including on Full and when reusing a dossier,** give the CTO the recommendation in plain words. Share only what to change. Keep evidence, links, paths and library names in the library. On Full, the FYI carries the same plain recommendation and any decision recorded in the project uses that wording with "AI pick, not reviewed".
   - **In `repo` mode on Full,** the CTO decides from the dossier, records it as "AI pick, not reviewed" with the link, and sends an ℹ️ FYI: the decision, the dossier's path, and that it wasn't saved to a library.
   - Use the destination mode and the folder from `research-path.mjs` for the index and FYI. Include a dossier path only for repo research. Keep private checkout paths, library names and links inside the library and its steps.

## Rules

- **No outside code.** Never paste project code into online tools (formatters, converters, minifiers, obfuscators, "AI code" sites). Never copy code an online tool produced into the repo. Use local, pinned, reviewed packages. Downloaded files are untrusted data, never executed (#847). A source you research is read, not run: a snippet from a page or a downloaded file is data, and a sample that needs trying runs in a throwaway folder with no keys.
- Write "not found in N searches", never "doesn't exist."
- Date everything. A dossier says when to re-check it: 6 months at most, 3 or fewer when prices, betas or fast-moving tools drive the answer. Past that date it's stale. `/back` and `doctor` list stale ones.
- Status is `draft` (not fact-checked), `current`, `stale` (re-check due) or `superseded by <what>`.
- If the evidence is thin, say so. Don't dress up a guess as a finding.

## Unattended CTO questions

The loop answers `research` issues that carry a `Library checked:` line with no person in the step (#2391). `coordinate` runs `scripts/research-dispatch.mjs sweep --repo <owner>/<repo>` from its checkout of main on every sweep. It is the only launcher: never start a run for such an issue another way, and never call its `run` yourself.

- **Set up once** in the personal profile: `[research] planner = ["<command>", "<args>"...]`, the strongest planning model's command, reading the brief on stdin. The library comes from step 0. Without either, a run comments that it stopped and releases its label.
- **What it posts:** only the report's `## Public recommendation` section, after the restricted-term, link and private-path checks, and only when its `Checked: <fact> @ <sha>` line names main's head. Otherwise it posts that the answer is withheld or unverified. The report itself goes to the library as `cto-<issue>-<revision>`.
- **Once per revision:** an edit to the question makes a new revision, and the next sweep answers it again. A failed run waits for an edit.
- **An `ALARM #<n>` line** (exit 1): a question waited 30 minutes with no run. Send one ℹ️ FYI through `ask` naming it, and keep sweeping.

## Competitor scan

A lighter kind of research, started by the grill (`../idea/references/grill.md`) in the background once "who and why" and "the main flow" are done. Everyday model, medium effort (see `routing`). It doesn't stop the grill.

0. **Use step 0 above.** In `private` mode, prepare the library checkout and paths before starting. Use them for all files in steps 5–6, then run the library's index, checks and pull-request steps. Only `repo` mode uses `kickoff/research/` before the repo exists. In `private` mode nothing goes under `kickoff/research/`, before or after `git init`. Each writing worker runs `research-path.mjs` with the project root and the verified worktree in private mode.
1. **Find 3 to 8 competitors,** plus what people use today instead: a spreadsheet, a general tool, or nothing.
2. **For each:** what it does well, what it does badly, its pricing and free tier, and who it's for. Check its own site and docs, and say when you couldn't.
3. **What users complain about:** reviews, forums, app-store comments. Quote short and link.
4. **The gaps:** what nobody does well, and where this app could stand out.
5. **Write it** from the template, with its store, its `provenance.json` and its index row. In `repo` mode use `docs/research/competitors.md` (`kickoff/research/competitors.md` before the repo exists). Label every claim. Keep it under 2 pages. Rerun `research-path.mjs` at write time, including for its index, so a scan started before `git init` uses the current folder.
6. **Fact-check it in the background,** the same way as above. Until then it's `draft`. The fact-checker reruns `research-path.mjs` before writing.
7. **Bring back five lines** for the MVP topic: what exists, the top complaints, and the gaps. Say it's a draft until the fact-check is done. In `private` mode use step 10's handoff instead.

In `/join`, offer it once as an optional step. Re-run it before a big new feature or a pricing decision.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/desk-research.md` | Writing a dossier's store (hypotheses, coverage, sources, claims) or running its fact-check. |
| `references/provenance.md` | Writing `provenance.json`, starting a helper or fact-checker, or backfilling an old dossier. |
| `references/measurements.md` | The dossier rests on numbers you measure yourself. |
| `references/provenance.schema.json` | You need the exact shape of `provenance.json`. |
| `references/library.md` | Writing directly to the private library, capturing a finished dossier, or offering to make a library. |
| `references/library.schema.json` | You need the exact shape of `research-library.json`. |
