---
name: writing-for-agents
description: Use when writing or editing what an agent reads ("write a skill", "update AGENTS.md", "this skill doesn't fire"). Text a person reads goes to writing-for-people.
---

# Writing for agents

An agent reads every word, every run. Each line you add takes attention from the others. Write less, and make every line change what the agent does.

## The voice

- **Blunt.** Say what to do: "Run `check`." Not "you may want to consider running the checks".
- **Short sentences.** One idea each.
- **Plain words,** about 8th-grade level. Explain a technical term in plain words the first time.
- **Say what to do, not what to avoid.** "Write one-line comments" works better than "don't write long comments": naming the banned thing puts it in the agent's head. Keep "Never" for hard lines, like the always-stop list, and pair it with what to do instead.
- **No hype, no filler.** A number, or nothing.
- **No private names, secrets or one repo's paths** in a kit skill. Write for the kind of task, not the one run you learned it from.

## A description that triggers

The description is the only part of a skill loaded every session. Its words decide when the skill fires. Adding a skill, changing its description, or its trigger fails? Load `references/descriptions.md` and follow every step before you commit.

## Steps that end on "done when"

- Number the steps in the order the agent does them.
- End each hard step with **Done when** and something the agent can check: a command passed, a file exists, every item on a list is covered. "Understand the code" can't be checked, so the agent stops early.
- Set the bar high where it matters. "Every acceptance check has a test" gets more work than "write tests".
- One word per idea, used every time. Pick a word the model already knows (red, green, tight, fence, tracer bullet) before you invent one.

## A skill, a reference file, or neither

| Put it in | When |
|---|---|
| `AGENTS.md` | Every session needs it. Rules and pointers only. Each line costs every session. |
| A skill | A job with steps that a person asks for in words, or that another skill or an issue's `Skills:` line names. |
| A reference file (`references/<name>.md` in the skill, or a `guide/` page) | Detail only some runs need: a long table, a recipe, the reasons. Give it a row in the skill's **References** table: the file, then "load when …". A `guide/` page gets its row in `guide/README.md`. |
| Neither | The model already does it, or the repo already says it (`package.json` scripts, config, `--help`). Point to the source. |

- **Make a new skill only** when it has its own trigger words, or another skill must name it. Otherwise add a step or a reference file to a skill that exists. Each skill adds a description to every session.
- In a skill, keep what every run needs. Move out what only some cases need.
- Each fact lives in one place. Link to it. A copy goes stale.

## Cut what changes nothing

Read each sentence and ask: if I delete it, does the agent act any differently? No? Delete the whole sentence, not a few words. Typical ones: "be careful", "write good code", explaining what the model already knows. Cut stale lines too: a renamed file, a step nobody runs. A document gets better as it gets shorter.

## Edit in `.agents/skills`, then sync

`.agents/skills/<name>/` is the master. `.claude/skills/` is a copy. Never edit the copy.

- **In the kit repo:** run `node scripts/sync-skills.mjs`, then `cd cli && npm run bundle && npm test`. Commit both copies and `plugin/`. Then `node scripts/sync-skills.mjs --check` must pass, run from the session before the pull request. `CONTRIBUTING.md` has the rest.
- **A parallel slice in the kit repo,** only when its issue or brief says an integration job owns the combined bundle: commit the master and its `.claude/skills/` copy, and leave `plugin/cli/` to that job. Without that line, follow the bullet above. `CONTRIBUTING.md`, "Parallel slices", lists what the pull request names.
- **In an app:** copy `.agents/skills` over `.claude/skills`. `npx onrails doctor` checks that they match, and `doctor --fix` copies them. A change to `AGENTS.md`, `.agents/` or `.claude/` gets the weakening review, and below Full the person's `human-approved` label too (`coordinate`, Rules).
- **Fixed a kit skill inside an app?** The kit should get the fix too. Draft an issue for the kit (see "Retro" in `back`).
- **A new skill in the kit:** the indexes it joins are in `references/descriptions.md`.

## Test it

Start a fresh session. Say a trigger phrase and watch. Did it fire? Did it do every step? Fix the words that failed, not the ones that only look long.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/descriptions.md` | a skill is added, its description changes, or its trigger fails: the description checklist |

---

Based on Matt Pocock's [writing-for-agents](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents) (MIT).
