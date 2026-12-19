# Place PMs

Load this when you place a batch of PMs (`SKILL.md`, "Place PMs").

For PMs, use only `~/.onrails/pm-roster.json`. Keep this regular file outside every Git repo with mode `0600` on POSIX. Store a JSON array with one object per PM. Each has `pm`, `account` and `channel` strings and a positive integer `priority` (1 is highest). Never copy roster rows or placement results into a repo or log.

1. Before placing PMs, send all contenders together to `node .agents/skills/routing/scripts/pm-roster.mjs` as a JSON array on stdin. Give each PM one object with `pm` and any requested `machine` or `checkSlot`. Include `account` only to check an existing assignment. Use nonempty strings without surrounding whitespace or control characters.
2. On failure, place no PMs. An unknown PM or a different account invalidates the batch. Never fall back to the project profile or the current session's account.
3. Read the JSON array on stdout. The script considers PMs in priority order, breaking ties in request order. It skips a PM if another winner already has its machine or check slot. **Done when** only the returned PMs run, each on its assigned `account`, `channel` and listed resources.
