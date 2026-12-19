# Merging main into a branch: conflicts and CHANGELOG union

Load from step 7, "Base behind main?", when merging main into a checked branch conflicts or both sides changed `CHANGELOG.md`. Step 7 still holds: a merge commit, never a rebase or a force-push of a checked branch; step 6.1 again on the merge commit; `carry` before you merge.

## Who fixes a conflict

- **Any file but the manifest conflicts? All of it goes back to the branch's lane,** the manifest too; you don't fix it in the merge checkout.
- **A conflict fix is a code change.** `carry` sends the merge commit back to review, and back to `qa` and security where they ran.

**Sent to the lane?** Stop here; read "CHANGELOG union" only if both sides changed `CHANGELOG.md`. Only the manifest conflicts? Read on.

- **You fix the manifest only.** A merge that conflicts only in `plugin/cli/kit/manifest.json`? Write that file from `manifest-merge.mjs` (`node .agents/skills/coordinate/scripts/manifest-merge.mjs <base> <ours> <theirs>`, from your checkout of main, on the three versions `git show :1:`, `:2:` and `:3:` give), add it, and commit the merge. Then `carry` as usual. Any other conflict goes back to the branch's lane, as today.

## CHANGELOG union

**Where `.gitattributes` has `CHANGELOG.md merge=union`,** that file never stops the merge. Then check the merged `CHANGELOG.md` once for an entry reworded or removed: when either side reworded an entry near the other side's change, union keeps the old wording beside the new, and a removed entry comes back. Keep only the newer wording, and drop the removed entry.
