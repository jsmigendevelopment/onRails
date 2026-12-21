# Place PMs

Load this when you place a batch of PMs (`SKILL.md`, "Place PMs").

For PMs, use only `~/.onrails/pm-roster.json`. Keep this regular file outside every Git repo with mode `0600` on POSIX. It holds a JSON array, one object per PM: `pm`, `account` and `channel` strings and a positive integer `priority` (1 is highest). Never copy roster rows or placement results into a repo or log.

1. First send all contenders together to `node .agents/skills/routing/scripts/pm-roster.mjs` as a JSON array on stdin. One object per PM: `pm`, plus any requested `machine` or `checkSlot`. Include `account` only to check an existing assignment. Strings are nonempty, with no surrounding whitespace or control characters.
2. On failure, place no PMs. An unknown PM or a different account invalidates the batch. Never fall back to the project profile or the current session's account.
3. Read the JSON array on stdout. The script considers PMs in priority order, breaking ties in request order. It skips a PM whose machine or check slot a winner already holds. **Done when** only the returned PMs run, each on its assigned `account`, `channel` and listed resources.
