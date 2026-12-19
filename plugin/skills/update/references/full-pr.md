## On Full, as a pull request

For the one builder `coordinate` or `/back` starts when `plan` says `pr`. Never cut a release: no version bump, tag or publish.

1. Branch from a fresh `origin/main`: `feat/<n>-update-onrails`, `<n>` being the loop's "Update onRails to <version>" issue.
2. Run the update for this project only, from a new temp folder outside it: `(cd "$(mktemp -d /tmp/onrails-update.XXXXXX)" && npx --yes onrails@latest update "<project root>")`. Leave out `--all`: plugins and global skills belong to the machine.
3. Run the project's checks, commit what changed, and open the pull request with `Closes #<n>`. Normal review, plus the weakening review if `AGENTS.md`, `.agents/` or `.claude/` changed.
4. Kept files (`.onrails-new`)? Merge them by hand in the same pull request, as `join` does.
