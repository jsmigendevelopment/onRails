# After a release: which apps are behind

Only the coordinator runs this, once per new onRails release. A single project's `/update` never does.

From a new temp folder outside any project, run `npx --yes onrails@latest versions --min <new version>` (#1786). Over `gh api` it reads each app's `.onrails.json` on its default branch and prints `ok`, `behind` or `unknown (<why>)` per repo. Repos come from `--repos owner/a,owner/b`, else `[family] repos` in `~/.onrails/config.toml`, never this repo. The output names private apps: keep it out of issues, comments and commits.

File nothing per app. Each app's own `/back` already offers its update pull request.
