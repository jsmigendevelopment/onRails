# After a release: which apps are behind

Only the coordinator reads this, once per new onRails release. A single project's `/update` never runs it.

The coordinator runs this once per release, from a new temp folder outside any project: `npx --yes onrails@latest versions --min <new version>` (#1786). It reads each app's `.onrails.json` on its default branch over `gh api`, and prints `ok`, `behind` or `unknown (<why>)` per repo. The list comes from `--repos owner/a,owner/b`, else from `[family] repos` in `~/.onrails/config.toml`, never from this repo. Its output names private apps: keep it out of issues, comments and commits.

File nothing per app. Each app's own `/back` already offers its update pull request.
