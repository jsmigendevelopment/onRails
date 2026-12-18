## On Full, as a pull request

Load this when you're the one builder `coordinate` or `/back` started because `plan` said `pr`. Never cut a release: no version bump, tag or publish.

1. Branch from a fresh `origin/main`: `feat/<n>-update-onrails`, where `<n>` is the issue "Update onRails to <version>" the loop filed.
2. Run the update for this project only, from a new temp folder outside it: `(cd "$(mktemp -d /tmp/onrails-update.XXXXXX)" && npx --yes onrails@latest update "<project root>")`. Leave out `--all`: the plugins and global skills belong to the machine, not to a pull request.
3. Run the project's checks, commit what changed, and open the pull request with `Closes #<n>`. It goes through the normal review, with the weakening review for a changed `AGENTS.md`, `.agents/` or `.claude/`.
4. Kept files (`.onrails-new`)? Merge them by hand in the same pull request, as `join` does.
