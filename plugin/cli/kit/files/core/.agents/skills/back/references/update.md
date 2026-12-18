# /back: route a newer onRails

Load this from `back` step 3 when the version line names a newer release or an update pull request or issue is open. The line stays second in the report; then return to step 3.

1. **Save the open lists:** `gh api "repos/<owner>/<repo>/pulls?state=open&per_page=100" --paginate --slurp > <cache>/<project>-update-prs.json`, and `issues?state=open&per_page=100` likewise into `<cache>/<project>-update-issues.json`.
2. **Plan:** `node .agents/skills/update/scripts/latest.mjs plan --prs <cache>/<project>-update-prs.json --issues <cache>/<project>-update-issues.json`. `plan` exits 2 when a list can't be read: open nothing.
3. **Follow its `action`:**
   - `pr`: **on Full,** file the issue "Update onRails to <version>" and start one builder on it, branch `feat/<n>-update-onrails`, with the `update` skill's "On Full, as a pull request" steps. Say so in the report.
   - `wait`: open no update. A `pr` or `issue` field names the existing update; with neither, the owner is unresolved and cached PR authorship unverified.
   - `suggest`: only the line. A major version (`fyi` is true) also goes out as an ℹ️ FYI through `ask`. Below Full, or with `[updates] on_full = "suggest"`, the person runs `/update` when they choose.
   - `none`: nothing is behind.

**Done when** `plan` gave an action and the report says what it did, or `plan` exited 2 and nothing was opened.
