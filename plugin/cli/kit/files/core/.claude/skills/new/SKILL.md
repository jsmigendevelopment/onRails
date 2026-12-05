---
name: new
description: Use when the person wants something new or different in a project ("/new", "I want to change X", "add a way to Y", "this should work differently", "something's off with Z", "I have a new idea for this app") - the one front door for a fix, a change or a feature. Asks one open question, sorts the answer itself against the record (ACs, decisions, design, MVP), says which it picked and why, and hands off to issues, grill, wireframes and pyramid. Never makes the person class it.
---

# /new: one front door for "I want something new or different"

The person says what they want in their own words. **You** sort it into a fix, a change or a feature, never them. Something that looks like a bug may be a choice they made on purpose and now want different. The record tells you which.

**This is the live thread** (rule 17 in `AGENTS.md`): ask, sort and record here. Hand the grill's long parts, wireframes, the pyramid cut and issue writing to a background sub-agent, and pass each result on when it reports back.

**Your brief came from another thread?** Never hand your own job down again: do it yourself, and start a sub-agent only where a step below says to.

**On Full automation** (`docs/stack.md`), ask only step 2's question. Every other wait in this skill becomes the recommended option, recorded as "AI pick, not reviewed" (`AGENTS.md`, "Full automation").

## Steps

1. **Where am I?** Check the folder before you ask anything.
   - **No project here** (no code, no `docs/`, no `AGENTS.md` beyond the kit's own): say *"There's no project here yet, so this starts a new one."* Then open `idea` and follow it from the top. Stop here.
   - **An existing repo that isn't set up** (code, but no `docs/state.md`): say *"This repo isn't set up with onRails yet, so we start with that."* Then open `join` and follow it from the top. Stop here.
   - **A known project** (`docs/state.md` exists): go on to step 2.

   `/idea` and `/join` stay their own commands. `/new` only points to them.

2. **Ask one open question:** *"What do you want to change or add?"* Let them answer in their own words: what they saw, what they want, an example. Never ask them to label it, and never offer them a list of kinds to choose from. Unclear? Ask one follow-up about **what they want to happen**, not about what kind of request it is.

3. **Sort it yourself, against the record.** Read what the app does now (the code, or the app itself through `test-by-hand-as-the-user`), then read what was decided:
   - the acceptance checks (`AC-<issue>-<n>`) of the issues that built that part (`git log --grep`, the issue bodies);
   - `docs/decisions.md` and `docs/decisions/`, searched for the area's words. Check each hit isn't replaced: `grep -rnE "Replaces decision <id>([^-0-9]|$)" docs/decisions.md docs/decisions/`;
   - `docs/design.md` (the screens, the states, the tokens) and `docs/mvp.md`;
   - `docs/features.md`, in case it's already a row.

   Then pick exactly one:

   | What you find | It's a | Because |
   |---|---|---|
   | The app breaks its own record: an AC, a decision or the design says one thing, and the app does another | **fix** | The record already says what's right. |
   | The app does what the record says, and the person wants it different | **change** | The old decision stands until a new one replaces it. A "looks like a bug" that was built on purpose lands here. |
   | Nothing in the record covers it | **feature** | It's new. |

   Both a fix and something more? Split it: one fix, and the rest as a change or a feature.

4. **Say your pick in one line, with the record.** Quote what you found, so the person can correct you:
   - fix: *"That's a fix: AC-412-2 says the list is sorted newest first, and it shows oldest first."*
   - change: *"That's a change: decision <id> chose a sidebar on purpose. I'll write a new decision that replaces it."* (the real id)
   - feature: *"That's new: nothing in the record covers exports."*

   They correct you? Take their correction and go on. Don't argue, and don't ask again. On Full, say it and go straight on.

5. **Hand off. Build no new machinery.** Each kind goes to the skills that already do the job:
   - **A fix:** open `issues` and write **one** issue now: what they saw, what the record says, the AC it breaks, and a try line. Tag it with the current pass. Never file a change as a fix.
   - **A change:**
     1. a short `grill`: only the topic it touches, three questions at most;
     2. write a new decision file, `docs/decisions/<issue>-<n>.md`, whose **Decision** line says `Replaces decision <id>` and names the old one. Its originator is **person**, with their words as the source. Leave the old decision as it is;
     3. `issues` writes the issue, and cites both decisions.
   - **A feature:**
     1. a mini `grill`: what it does, who it's for, and the decisions people forget, for this feature only;
     2. `wireframes` if it adds or changes screens;
     3. `pyramid` cuts it into thin steps a person can try;
     4. `issues` writes one issue per step.

     **When:** below Full, ask *"Build it now, in this pass, or next pass?"* and recommend one. On Full, it goes in `docs/features.md` for the next pass gate, unless the person said now.
   - **Too big for the current pass** (a new area of the app, a new outside service, or a data migration), whatever its kind: don't cut it now. Add a `docs/features.md` row in the person's words, originator **person**, status `idea`, so the next pass gate's re-plan places it. A data migration also goes on the always-stop list's path: the person says go before it runs.

6. **Report, in at most 5 lines:**
   - what you filed: the issue numbers with links, or the `docs/features.md` row;
   - the decision it replaces, for a change;
   - when the loop picks it up: the current pass (the loop's next sweep claims a `ready` issue), or the next pass gate's re-plan for a `docs/features.md` row;
   - how they'll try it: the issue's try line.

## Done when

- The person answered one open question, and never chose the kind themselves.
- Your pick was said in one line that quotes the record.
- A fix has one issue; a change has a new decision that names the one it replaces, and its issue; a feature has issues or a `docs/features.md` row.
- The report names what was filed and when the loop picks it up.
