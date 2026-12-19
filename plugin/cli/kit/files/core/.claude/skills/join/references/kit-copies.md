# Kit copies next to the person's files

Step 8 of `join`, when the repo already has its own instruction files or the kit left its copies beside them. Merge, don't overwrite, and show the diff before you commit.

## Where the kit's copies are

| The kit's copy | Name before the rename to onRails |
|---|---|
| `AGENTS.onrails.md` | `AGENTS.kit.md` |
| `*.onrails-new` | `*.kit-new` |
| `.codex/config.onrails.toml` | `.codex/config.kit.toml` |

Look for both names, and treat the older ones the same way.

## Presenting the differences

1. **`AGENTS.md`.** If the kit's `AGENTS.onrails.md` is next to it, merge that in: the kit's standing rules, the always-stop list and the commands table. Then delete the copy.
2. **The other copies.** List each one the kit left next to the person's files, with the file it sits beside, for them to compare.
3. **Show the diff.** Show the person the `AGENTS.md` diff and the list before you commit.
