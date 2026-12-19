# Prepare the pull request

Build step 12 sends you here once its checks pass. Local mode (step 13) opens no pull request and skips this file. Hands-on without the person's go stops at step 12's push.

**Updating an open pull request's description?** Read "The body" and step 3, then stop. A new push also reruns step 5.

## The body

In this order, short and factual: reviewers judge the diff.

- `Closes #<n>` and the issue's try line.
- Per AC ID, its test file or the `agent` steps to try.
- Deleted or relaxed a test? One line per test file: `Authorized by: <file> · guard: <what it no longer checks> · issue: "<the issue's own words>"`, only if the issue has such words (#2419).
- Step 12's output: the `Counterexample tried:` line, the `Checks:` lines from `evidence.mjs run`, a risky-lane PR's self-attack attempts and any `Size exception: <reason>` line.
- Step 2's run line, last. On an update, keep the one already there.

## Open it

1. **Open the pull request as a draft** (`gh pr create --draft`, or a normal one if GitHub refuses drafts), with the body above.
2. **End the body** with the output of `node .agents/skills/coordinate/scripts/insights.mjs line job job=build issue=<n> outcome=pr-opened model=<model> effort=<effort> tool=<tool> started=<started>`, pasted as printed (`<started>` is your start record's `at`). Its last line is the run line: job, model, effort and time so far (#129).
3. **Post the description's body record,** right after `gh pr create`, and again after every edit of the description. Save the PR with `gh api repos/<owner>/<repo>/pulls/<n> > <saved.json>`. Then, as its own command, run `node .agents/skills/ask/scripts/body-record.mjs line --json <saved.json> <n> --expect <the file you gave --body-file>`. Exit 0: post its one line as a comment on the PR. Exit 1: the live description isn't the text you wrote. Post nothing, and say so in your report. `pr-rules.mjs` reads the newest record where GitHub refuses GraphQL (#1691).
4. **Before you post the ready line,** run `node .agents/skills/coordinate/scripts/missing-records.mjs <n> --repo <owner>/<repo> --sha <your pushed head>` and post its list with the line: a list, never a check's pass.
5. **Post the preview,** where the project's `package.json` has `deploy:preview`: run `pnpm deploy:preview <n>` once the pull request is open, and again after each push, on the pushed head with nothing uncommitted. Link it in your report and on the pull request (the pack's script keeps one comment), for review and `qa`. A sign-in or key blocks it? Climb "Try before you block" in `ask`, report what's left, and go on.
6. **Then add** `node .agents/skills/coordinate/scripts/board.mjs event pr-opened issue=<n> pr=<n> title="..."`, and go back to build step 13.
