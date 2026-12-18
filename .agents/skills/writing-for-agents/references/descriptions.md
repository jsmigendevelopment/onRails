# The description checklist

Load this when a skill is added, its description changes, or its trigger fails. The description is the only part of a skill loaded every session. Its words decide when the skill fires.

1. **Start with "Use when"** and the job.
2. **Then, in quotes, the words people really say:** `("debug this", "it's broken")`. One phrase per distinct case. Three ways to say the same case is one case.
3. **Use the words the person, the issues and the other skills already use.** Shared words make it fire.
4. **At most 250 bytes, triggers only:** the steps go in the body. In the kit, `node scripts/sync-skills.mjs --check` fails a longer one.
5. **A skill that doesn't fire?** Fix the description's words first. Copying the skill into `AGENTS.md` is the last resort.
6. **A new skill in the kit:** add it to the skills list in `AGENTS.md`, the skill count and table in `README.md`, the cheat sheet if a person might type it, and a `CHANGELOG.md` line.

**Done when** each step holds, `node scripts/sync-skills.mjs --check` passes in the kit, and a fresh session fires the skill on each quoted phrase.
