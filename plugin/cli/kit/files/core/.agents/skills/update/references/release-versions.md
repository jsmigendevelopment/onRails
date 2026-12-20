# After a release: which apps are behind

Coordinator only, once per new onRails release; a single project's `/update` never runs it.

From a new temp folder outside any project: `npx --yes onrails@latest versions --min <new version>` (#1786). It reads each app's `.onrails.json` on its default branch over `gh api` and prints `ok`, `behind` or `unknown (<why>)` per repo. Repos: `--repos owner/a,owner/b`, else `[family] repos` in `~/.onrails/config.toml`, never this repo. The output names private apps: keep it out of issues, comments and commits.

File nothing per app: each app's own `/back` offers its update pull request.
