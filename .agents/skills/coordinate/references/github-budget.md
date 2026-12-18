# GitHub API budget

Load at Start and whenever a sweep reads GitHub: the batched reads, verifying cached records, and the rate-limit steps.

## Go easy on the GitHub API

Every agent and every app on one account shares one hourly limit. Git pushes and pulls don't count, but reads of issues, pull requests and checks do.

- **Only you read the board.** Builders and reviewers never poll GitHub. They work, push, comment once, and exit.
- **One batched read per sweep:** a single `gh issue list` and a single `gh pr list`, using `--json` with only the fields you need (labels, assignees, head commit, check status, and the fields in `board.md` so the board can use the same output). Don't fetch issues or pull requests one by one.
- **Verify the cached records:** pass each needed issue with its nested comments from the batched JSON (saved through `edit-data.mjs`, as `board.md` "Render" shows) to `node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json`. Use the checkout origin’s GitHub owner login or the owner from a repository response you already have. Read the text the command returns.
- **Replies:** for issues labelled `needs-human`, use the verified comments in the cached issue list. A reply marked `trusted` from the person answers it (see "Replies" in `ask`).
- **Act on events, sweep every 10 minutes at most.** Never loop on a timer faster than that.
- **Check `gh api rate_limit` before a sweep.** It's free. Read both `resources.core` and `resources.graphql`: `gh issue list` and `gh pr list` spend the GraphQL one.
  - **Under 20% left on either:** sweep every 30 minutes and start no new builders: `T interval 30`. Back above 20%: `T interval 10`. A one-shot's next arm uses the new interval. A repeating timer: only on `changed`, stop it and arm one at the new interval (Start, step 1).
  - **Rate-limited:** `remaining` is 0 on either, or any `gh` call fails with a rate-limit 403 or 429. Switch to local mode (`references/local-mode.md`) until the later of the two `reset` times, or, for a secondary limit, until its `retry-after` seconds have passed. Follow rule 11 in `AGENTS.md`: an ℹ️ FYI with that time.
  - **Save each sweep's lists** where local mode reads them: the cache in `board.md`, "Render".
