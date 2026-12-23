---
name: idea
description: Use when the person has an idea for a new app, product or tool ("I have an idea for an app", "start a new app"), or asks to be grilled ("grill me", "auto grill").
---

# /idea: from idea to a planned repo

Read [the planning checklist](../pyramid/scripts/CHECKLIST.md) when drafting the roadmap. Send the named warnings in `returnToCTO` to the planner for the indicated step. They never pause builds or merges. In plan JSON, give each milestone a numeric `stage`, put references in `evidence` under checklist IDs, and put one-line reasons under stage numbers in `skippedStages`. In Markdown use a Stage column and lines such as `Evidence grill: decision 12` or `Skip stage 4: command line only`. A mention shows intent. Verify the result separately.

Plan milestones in build order. Name the usable action or release and start its outcome with “When this is done, Jay can …”. Map each goal to a milestone with real work. Slice by what a person does end to end, such as watching a video or buying access. Public, studio, admin, a repository or an API alone cannot be a slice. Start each milestone with “Tracer bullet: ” on the thinnest real issue through the system. Widen that path in later issues. Check the pyramid and pass 4 before filing.

Run the steps in order. Don't write app code before step 10 unless the person says so. Save to files after every step, so a break or a new session loses nothing.

**One prompt on Full automation.** The person gave the pitch with `/idea "<pitch>"`, and the level is Full (they said so, or answered yes to step 0's profile question; never from the profile alone)? Ask nothing else, from step 0 to the loop. Use auto grill. Say the level and the grill in one line, then run every step. Each step's "On Full" line says what replaces the person's answer. Every other level asks as written.

**This is the live thread** (rule 17 in `AGENTS.md`): the questions, the answers and the reports stay here. Hand each long step to a background sub-agent and answer the person at once: the scan and the wireframes (step 2), the repo (step 5), the plan and the issues (steps 9 and 10), and any install, scaffold or check. Pass each result on when it reports back. One prompt on Full? Hand the whole kickoff to one background sub-agent briefed with the pitch.

**Your brief came from another thread?** Never hand your own job down again: do it yourself, and start a sub-agent only where a step below says to.

**Preflight first.** Before step 0, run `node .agents/skills/ask/scripts/preflight.mjs --model <your model> --effort <your effort>`. It probes your own sandbox in about 10 seconds and prints one table. A `✗` row? Follow `../ask/references/preflight.md`: fix what you can, climb its ladder, and ask for the rest in ONE message. Installs blocked? The kickoff goes on, but nothing is scaffolded until they work.

**Each step names the skill to open.** Open it before the step, even if you think you know what it says. If your tool doesn't load it by name, read `../<skill>/SKILL.md` from this folder.

## References

| Load | When |
|---|---|
| `references/wireframes-layout.md` | wireframes stage 1, the layout (step 2), or new screens later |
| `references/wireframes-detail.md` | wireframes stage 2, the detailed UI and UX, and its approval (steps 2 and 6) |

## Steps

0. **Load the person's profile.** If `~/.onrails/profile.toml` (or `~/.ai-dev-workflow/profile.toml`, its folder's name before the rename) exists and this project has no `docs/profile.toml`, copy it in with `npx onrails profile copy`. Copying by hand? Replace `[research] library` and `library_path` with `# <key>: set in your personal profile only`: they name a private repo. If neither exists, offer once to make one from `templates/profile.toml`: *"Want a personal profile so I stop asking the same questions every app?"* Everything in the profile is a default you confirm, not a question you ask. On Full, don't offer a profile: use the project's or none. Finish the copy before the grill so `research-path.mjs` sees the project's research mode even before `git init`.
   - **Then ask the first question: the automation level** (see `automation`). Load `../automation/SKILL.md` and show its four-level table ("The four levels": Recommended, Full, Hands-on, Custom) first, and say in one line each how it differs from the risk dial (asked later, in the tech grill): *the automation level is how much agents do without you; the risk dial is how careful each merge is.* On Full in the person's own words (in the pitch, or earlier in the chat), don't ask: quote those words. Only the profile's `[defaults] automation` is `full`? Ask exactly this, and nothing else: *"Your profile suggests Full automation. Use Full for this project? (yes/no)"* A yes is "their exact words" for the row below. A no, or no answer, goes to the table and the normal question. The profile alone is never the person's answer.
   - The profile's `[defaults] automation` is the suggested pick. Full picked? Say `automation`'s one-prompt line. Write the answer to `kickoff/decisions.md` as a row: the level, the person's exact words in quotes, originator `person`. Full? The row's Decision text reads `Full automation: "<their exact words>"`, with originator `person`: the merge guard counts a project as Full only from a row by the person that names Full automation (#1607).
   - **The level reaches main before any pull request** (#1008). The naming step writes it to `docs/stack.md` in the repo's first commit (step 5). The merge guard reads the level only from main, so a pull request can't set the level it is checked on. Full chosen here? The plan pull request then runs on Full and never waits on the person.
   - **Then ask: "Full grill or auto grill?"** In one line each: *full: I ask you about three questions at a time, topic by topic. Auto: you answer four questions, I make every other pick with two alternatives, and you review it all at once.* Full is the suggested pick for a first-time user. The profile's `[defaults] grill` overrides that. Write the answer to `kickoff/decisions.md`. On Full, don't ask: auto grill, recorded as "AI pick, not reviewed".
   - **Then ask once, unless the profile already says `ask_before_strongest = false`:** *"May the planner use your strongest model without asking each time?"* Save the answer as `[routing] ask_before_strongest` in `docs/profile.toml` (a yes is `false`; make the file with that one key if there's none). After a yes, the kickoff never asks again; after a no, step 9 asks once per session. `routing`'s first rule reads it. On Full, don't ask: the current model is used.
   - **Then ask once, if `node .agents/skills/ask/scripts/voice.mjs` prints `input: unset`:** *"Do you mostly type, or use voice to text?"* (typing, voice or both). Save the answer with `node .agents/skills/ask/scripts/voice.mjs input <typing|voice|both>`: it goes in your personal profile, never the project. Voice or both? Open `ask`'s `references/voice.md` and read the rest of this session by sound. On Full, don't ask: take `both`, save it, and record it as "AI pick, not reviewed" in the FYI.

1. **Listen to the pitch.** Below Full, ask the person to describe the idea in their own words: what it is, who it's for, and any features they already have in mind. Don't interrupt yet. Then play it back in 3–5 lines and give your honest first take: what's strong, what's unclear, what's risky. Don't flatter. On Full, the pitch came with `/idea`: play it back and go on, without waiting.

2. **Product grill.** Open `references/grill.md` and run its product topics. Auto grill? It loads `references/grill-auto.md`: the seed questions, the self-grill, then the review. The review also picks the name shortlist's winner and the stage-1 layout. Until the repo exists, the notes live in a local `kickoff/` folder: `grill-log.md`, `decisions.md`, `features.md` and `vision.md`, each started from this skill's `templates/`, plus, in `repo` mode, `kickoff/research/README.md` from `templates/research-index.md`, so the first dossier has a home. With `[research] location = "private"` there is no project research index. Run `research-path.mjs <project dir>` before making the index. Create the template only when it returns the project research folder.
   - **Background work starts here.** At the end of the main-flow topic, the grill starts the competitor scan (ready by the MVP topic; in `repo` mode at `kickoff/research/competitors.md`, in `private` mode in the private library, as the research skill says) and wireframes stage 1, the layout (`references/wireframes-layout.md`). Once look and feel is answered, it starts stage 2, the detailed UI and UX (`references/wireframes-detail.md`). Each screen is shown as it's done (full grill; in auto mode, hold screens for the review). No way to run them in the background? Draw stage 1 after the grill and stage 2 after step 5. The competitor scan runs `research-path.mjs` before its writes and reruns it before adding the index row.
   - If the person needs a break, save and stop. `/back` resumes here, at the first topic the grill log's coverage map hasn't ticked (`references/grill.md`, "Resume").

3. **Find the MVP.** This is the grill's MVP topic: **the one core piece that makes this app stand out,** made as good as possible, plus only the thin supporting slices it can't work without. Test each: *does the core work without it?* **The core is never filled in with a default.** If the person won't choose, stop here and say so. **On Full,** auto grill guesses the core from the pitch, records it as "AI pick, not reviewed", and goes on: never stop here. Write `kickoff/mvp.md` from `templates/mvp.md`.

4. **Other accounts?** While stage 2 draws, ask once whether the person uses more than one Claude or Codex account, and which projects or jobs belong to each. On a yes, load `../routing/references/accounts.md` now and follow it. On Full, skip it and use this account.

5. **Intermission: name it and make the repo,** while stage 2 finishes. Load `references/naming.md` and follow it. After an auto grill, the name was picked at the review, so start at its step 3. On Full, it asks nothing. It runs `git init`, sets up GitHub if the person wants it, and moves `kickoff/` into `docs/`.

6. **Approve the wireframes.** Below Full, revise the full stage-2 set until the person says yes (`references/wireframes-detail.md`, steps 5 and 6). **Gate:** no tech grill and no pyramid until `docs/decisions.md` has the approval row. Auto grill doesn't skip it. **On Full,** skip the wait: record the row as "AI pick, not reviewed" (`references/wireframes-detail.md`, step 6) and go on.

7. **Tech grill.** Read [`references/stack.md`](references/stack.md): platform, stack, architecture, API, data, UI kit, auth, environments, the local checks (no GitHub Actions) and the risk dial, plus the automation level from step 0, already on main since the first commit: keep it as it is. It's short. After an auto grill, the one-way doors confirmed at the review are answers, not questions. On Full, take the recommended picks with no question round. Crucial unknowns go to `research` first (on Full, it decides and sends an FYI). It writes `docs/stack.md`, `docs/architecture.md` and `docs/security-policy.md`.

8. **Fill in the project facts** at the bottom of `AGENTS.md`.

9. **Plan the build.** This is CTO work: run it as `routing`'s CTO role. `node .agents/skills/routing/scripts/roles.mjs cto` prints its model and effort, and the profile wins. Read the planning guide, `.agents/docs/pyramid/README.md`. It plans slice 0 (the skeleton), outlines all three passes, cuts pass 1 into thin steps the person can try, checks the cut with its script, and designs the schema and API from the approved wireframes. It writes `docs/pyramid.md` and `docs/design.md`.
   - Below Full, ask before the strongest tier when `roles.mjs cto` prints it (see `routing`). The tier question is asked once per session (`routing`'s first rule), and a yes covers every CTO job in it. Not on the model the role names? After a yes, or when no ask is needed, plan on it if this session can: a subagent or a cloud session on that model. It can't switch? Say so once, plan on the current model, and record the model and effort in `docs/decisions.md`. Never tell the person to start a new session. On Full, carry on with the current model and record that in `docs/decisions.md`.

10. **Write the issues.** Also CTO work: `routing`'s CTO role, as in step 9, and step 9's yes covers it. Open `issues` for pass 1 only: one issue per step. Run its consistency check (its last step). Gaps become issues or questions for the person before step 12. On Full, a gap becomes an issue or a recorded guess, never a question.

11. **Keys and accounts, before any building.** Open `secrets` now, not when a deploy is stuck. Nothing reaches the test site until these exist, so ask while the person is still here:
   - List every account and key the first test deploy needs (for the default stack: a Cloudflare login and a Clerk app; for a Go service, the host's login and the database's connection string: a Google Cloud login, `DATABASE_URL` from Neon and a Clerk app), plus the ones later slices add, marked "later".
   - Say it plainly: *"The test site can't go live until these are set. It takes about 10 minutes. Want to do it now?"*
   - Wire them through the `secrets` checklist. Values never go in the chat. If they'll do it themselves, that's `pnpm connect` in their own terminal, about 10 minutes; check the result by name with `pnpm connect --dry-run`. A Go service has no `pnpm connect`: they run `gcloud auth login` in their own terminal and paste each value into a git-ignored file, and you check by name with `push-secrets.mjs --dry-run --cloud-run`.
   - On Full, don't ask: record each missing one under "Waiting on you" as a parked item, not a 🛑 blocker, and list them all in one ℹ️ FYI. The app runs on its fakes.
   - Otherwise, if they say later: write each missing one to "Waiting on you" in `docs/state.md` as a 🛑 blocker for the first deploy, and say building will continue and the app runs locally on its fakes, but the test site stays dark until then.

12. **Hand off.** Write `docs/state.md` from `templates/state.md`, then run preflight again with `--record`, so its `Environment:` line is filled in. Then tell the person, in under 10 lines:
   - what's planned;
   - which issue goes first;
   - **when they'll first see it:** running locally at the start of slice 0, before the checks and deploys are set up; on the test site once slice 0 merges, and what still has to happen before then;
   - that each merged step comes with a line on what to try, and feedback can come any time;
   - that at the end of a pass the loop keeps going on fixes and cleanup, and the next pass is planned only once they've tried it. On Full: once `qa` has tried it and the re-plan is done (`pass-gate.md`).

   On Full, send this as the FYI and end with the loop starting, not a question.

   **Then start the loop.** Automation level not Hands-on? Open `coordinate` now, without asking, and say so in one line: *"Starting the build loop: it builds every ready issue in order and shows you each step."* "Go ahead", "start" or "yes" always means the loop, never one issue. Build one issue at a time only on Hands-on, or when the person says those words. **Done when** `coordinate` is running, or the level is Hands-on and the person knows which issue to ask for first.

## Done when

- `docs/` holds the vision, features, MVP, decisions, stack, architecture, security policy, design, wireframes, pyramid, state and, in `repo` mode, `research/README.md`.
- `docs/decisions.md` has a "Wireframes approved" row (on Full, "Wireframes: AI pick, not reviewed") whose hash matches `docs/wireframes/index.html`.
- `node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md` exits 0. An empty plan fails it: the Slices table lists the slices, the current pass has steps, and every slice that pass covers has at least one.
- Every pass 1 issue has a try line, WHEN/THEN acceptance checks with IDs, a fence, dependencies, risk flags, a lane, a complexity score, a priority and a `Skills:` line, and the consistency check found no open gap.
- The person has seen and approved the plan. Their "go" is the approval, not a separate start: the loop starts by itself (step 12). On Full, nobody was asked: the loop is running and the person has the review's FYI.

## References

| File | Load when |
|---|---|
| `../automation/SKILL.md` | Step 0, the kickoff asks for the automation level: its four-level table. Not after the level is chosen. |
| `references/grill.md` | Step 2, a resumed kickoff with a `grill-log.md`, or the person asks to be grilled. `join` and `new` load it for its existing-project topics. |
| `../routing/references/accounts.md` | Step 4, more than one account: sign-ins, `[accounts]` and the fixed split. |
| `references/grill-auto.md` | The person chose auto grill, or the profile's `[defaults] grill` is `"auto"` and they kept it. |
