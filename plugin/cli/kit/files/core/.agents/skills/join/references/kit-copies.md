# Kit copies next to the person's files

Step 8 of `join`, when the repo already has its own instruction files or the kit left its copies beside them. The entry step keeps the rules: merge, don't overwrite, and show the diff before you commit.

## Where the kit's copies are

| The kit's copy | A repo set up before the rename to onRails | Do this |
|---|---|---|
| `AGENTS.onrails.md` | `AGENTS.kit.md` | Merge it into `AGENTS.md`, then delete it. |
| `*.onrails-new` | `*.kit-new` | List it for the person to compare. |
| `.codex/config.onrails.toml` | `.codex/config.kit.toml` | List it for the person to compare. |

Look for both names, and treat the older ones the same way.

## Presenting the differences

1. **`AGENTS.md`.** If the kit's copy is next to it as `AGENTS.onrails.md` (or `AGENTS.kit.md`), merge that in: the kit's standing rules, the always-stop list and the commands table. Then delete the copy.
2. **The other copies.** List each one the kit left next to the person's files, with the file it sits beside, for them to compare.
3. **Show the diff.** Show the person the `AGENTS.md` diff and the list before you commit.
