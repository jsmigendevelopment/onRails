# back: step 0 with a Google Sheet

Load only for `/back` step 0 with `[board] sheet` or `[worklog] sheet` in the profile and the Google Sheets connector. Its presence command, report line and who to tell stay in `SKILL.md`.

## Presence tab (`[board] sheet`)

**Before** `worklog.mjs presence back`, read the Presence tab and note whether it's a stale away ("The Presence tab" in `../../coordinate/board.md`). **After** it, write the Presence tab, so it says `here` everywhere. A stale tab counts as `staleAway` true: report *"An /afk from <since> was never ended, so the loop treated you as unknown."*

## Worklog sheet (`[worklog] sheet`)

Run `node .agents/skills/afk/scripts/worklog.mjs pending`, append each line as a row (time, project, event, machine, branch, note), then `node .agents/skills/afk/scripts/worklog.mjs pending --mark`. Cloud sessions keep hours this way: their local log disappears with the container.
