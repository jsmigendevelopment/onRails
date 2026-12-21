# Second and weakening verdicts

Load this from `SKILL.md`'s Verdict section only when your brief assigns one of these: a re-review of a merge commit, the separate weakening review, or the weakening line the one code review writes. A first review with neither assignment never needs it. The mandatory stops, the merge rules and the lines every verdict carries stay in `SKILL.md`.

## A re-review of a merge commit

`coordinate`'s "Base behind main?" merges main into the branch and runs the checks again on that merge commit. Your verdict on it is a second verdict comment of the same shape as the first: it starts with `Code review: <verdict> @ <sha>` and has its `Checks:` line at the start of its own line, both with the merge commit's full sha, never the old head's. Keep every other line `SKILL.md`'s Verdict section requires. For example, with merge commit `dddddddddddddddddddddddddddddddddddddddd`:

```md
Code review: approve @ dddddddddddddddddddddddddddddddddddddddd
<the other lines SKILL.md's Verdict section requires>
Checks: pass @ dddddddddddddddddddddddddddddddddddddddd
```

No quote mark, indent or text goes before the `Checks:` line, and nothing goes after its sha. Harvest keeps only one `Checks:` line per comment.

## The separate weakening review

Briefed as the weakening review (Full automation)? Follow "The weakening review" in `../automation/references/full.md`: one question, then the exact pass or fail comment. The comment is all: `coordinate` runs the guard from the session before the merge, so no label and no re-run.

## The combined weakening line

When `docs/stack.md` says the one code review writes the weakening line (the kit's own repo, decision 28), there's no separate weakening review, so you are it, on every pull request. The guard watches more than step 8 names (deleted tests, `package.json` check keys, `docs/stack.md`; the full list is in `../automation/references/full.md`).

Answer its one question: **does this weaken, skip or delete any check or rule?** For example, a removed or loosened test, a raised budget, a lint rule turned off, a hook removed, or a `skip` or `eslint-disable` with no issue number.

Then put the line in your verdict comment, right after the second line:
- `Weakening review: pass @ <full head sha>` only on no, or when the issue asked for it;
- else `Weakening review: fail @ <sha>` with the lines.

Never both: a comment with both lines is a fail.
