# Stage a kit lesson

Read this only for a finding with `belongs: kit` (`retro`, Routing).

A kit lesson stays local (#2416). At every level, Full included, nothing goes upstream: no issue, comment or search in the kit's repo, because no sender bound to the owner's consent exists yet.

1. Write the lesson record as JSON in your temp folder, never in the repo. Its keys are exactly `kit_version`, `component`, `category`, `tool`, `model_family`, `automation`, `cost` (`extra_runs`, `hours_stuck`), `lesson`, `suggested_fix` and `repo_key`; no title or body.
2. Stage it: `node .agents/skills/retro/scripts/kit-lesson.mjs stage <file>`. It runs `lesson check`, keeps an accepted lesson in the clone's git folder and never echoes the draft. Never quote the draft in a diagnostic, the retro, `docs/state.md` or the FYI.
3. Refused (exit 1)? Rewrite it in the kit's own words and stage it once more, or drop it. Exit 2? Drop it and write "kit lesson not staged" in the retro.
4. Write "draft for the kit" as the link and list it in the FYI. Any fix in this project is still a project issue (`retro`, Routing).
