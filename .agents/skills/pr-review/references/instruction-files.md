# Instruction files (step 8)

Load this from `pr-review` step 8 when the diff may touch agent rules or a check file. The step's verdict rule stays in `SKILL.md`; this file holds the full path list.

**The paths.** The diff touches the instruction files if it changes any of these:
- `AGENTS.md` or `CLAUDE.md`;
- anything under `.agents/`, `.claude/`, `.codex/` or `.github/`;
- a check file the guard protects: lint, type, test or budget config, or a check script. The full list is in `../../automation/references/full.md`.

**What to do.** Say so in the verdict. Below Full, that needs the person. On Full, the code review and the local guard decide it, with the weakening review standing in for the person (`automation`'s `references/full.md`, "The weakening review"). The `Needs the person` line in `SKILL.md`'s Verdict section follows the same rule.
