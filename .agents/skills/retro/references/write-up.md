# Write the retro down

Read this at step 6, once every finding has its action (step 4) and every carried action its verdict (step 5).

1. **The retro.** Copy `.agents/skills/retro/templates/retro.md` to `docs/retros/<date>-<scope>.md` and fill it in.
2. **The paired numbers.** Save the gatherer's numbers to the file the template's `**Numbers:**` line names: the same step 2 command with `--json`, to `docs/retros/<date>-<scope>.json`. It exits non-zero? Report its error in one line and go on.
3. **The state line.** Add one line under "Retro" in `docs/state.md`: the date, the scope and each finding's link.
4. **The pull request.** A background sub-agent commits and opens the pull request (rule 17); don't wait for it.
5. **Hand off.** If `/back` called this skill, go on to step 7. Any other caller skips it. A failed rerun hands off here too, once.

**Done when** both files exist, or the failed rerun is reported, and every finding in the retro has a link (an issue number or "draft for the kit", Routing).
