# back: step 0 with a Google Sheet

Read this only when `/back` step 0 found a sheet in the profile (`[board] sheet` or `[worklog] sheet`) and you have the Google Sheets connector. A local return, with no sheet or no connector, never loads it. Step 0's presence command, its report line and its rule on who to tell still run from `SKILL.md`.

## Presence tab (`[board] sheet`)

1. **Before** `worklog.mjs presence back`, read the Presence tab and note whether it's a stale away (see "The Presence tab" in `../../coordinate/board.md`).
2. **After** it, write the Presence tab, so it says `here` everywhere.
3. A stale tab counts as `staleAway` true: say in the report *"An /afk from <since> was never ended, so the loop treated you as unknown."*

## Worklog sheet (`[worklog] sheet`)

Copy the new entries to that sheet: run `node .agents/skills/afk/scripts/worklog.mjs pending`, append each line as a row (time, project, event, machine, branch, note), then run `node .agents/skills/afk/scripts/worklog.mjs pending --mark`. This is how cloud sessions keep their hours, because their local log disappears with the container.
