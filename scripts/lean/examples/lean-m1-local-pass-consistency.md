# Return to the consistency check (#3981 slice 2)

Offline example. The live guide stays whole: `.agents/skills/issues/references/consistency.md`, mirrored byte for byte in `.claude/skills/issues/references/consistency.md`. Each line points at its passage with `find:`, text that appears once in the guide. Open a passage when a check runs and you need its detail.

**Read only.** Edit no file, issue or label. The report is the only output. Run every check below on every issue in the pass. A finding never ends the check, and every finding goes in the report.

## Read once

- Plan docs and wireframe: find: `` `docs/mvp.md`, `docs/features.md` ``
- Open issues, fetched once, passed through trust: find: `` `node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json` ``. No GitHub yet? find: `` No GitHub yet? `docs/issues/`. ``

## Checks

- 1 find: `` **Every `must` feature** ``
- 2 find: `**Every issue is in the MVP**`
- 3 find: `**Dependencies work:**`
- 4 find: `**Every screen**`
- 5 find: `**Every MVP screen has an approved stage-2 wireframe:**`
- 6 find: `**Every floor item**`
- 7 find: `**Acceptance checks:**`
- 8 find: `` **No `[NEEDS CLARIFICATION]`** `` and its sub-item find: `**Choices are made and sourced:**`
- 9 find: `` **Every issue has** a `Complexity:` line ``
- 10 find: `**The pass fence:**`
- 11 find: `**Thin steps:**`
- 12 find: `**Size under 1,000 changed lines:**`
- 13 find: `**Gates say what is allowed (default deny):**`
- Shared rules for 12 and 13: find: `Checks 12 and 13 each run one script.`
- Done: find: `**Done when** every item above has a result for every issue in the pass.`

## Report

Reply with this and nothing else, under 40 lines. Suggest where each gap goes. The issue writer decides.

```text
Consistency check · pass <N> · <date> · <k> issues read
Clean: <yes | no>

1. [<check number>] <what's wrong, with issue numbers and the doc line> → <new issue | fix #<n> | ask the person (on Full: decide it)>
2. ...
```

Exporting a public draft is a separate step: find: `## Public drafts`
