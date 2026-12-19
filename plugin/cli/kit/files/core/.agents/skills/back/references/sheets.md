# back: step 0 with a Google Sheet

Load only when `/back` step 0 found `[board] sheet` or `[worklog] sheet` in the profile and you have the Google Sheets connector. Step 0's presence command, report line and who to tell stay in `SKILL.md`.

## Presence tab (`[board] sheet`)

1. **Before** `worklog.mjs presence back`, read the Presence tab and note whether it's a stale away ("The Presence tab" in `../../coordinate/board.md`).
2. **After** it, write the Presence tab, so it says `here` everywhere.
3. A stale tab counts as `staleAway` true: say in the report *"An /afk from <since> was never ended, so the loop treated you as unknown."*

## Worklog sheet (`[worklog] sheet`)

Run `node .agents/skills/afk/scripts/worklog.mjs pending`, append each line as a row (time, project, event, machine, branch, note), then run `node .agents/skills/afk/scripts/worklog.mjs pending --mark`. Cloud sessions keep their hours this way: their local log disappears with the container.
