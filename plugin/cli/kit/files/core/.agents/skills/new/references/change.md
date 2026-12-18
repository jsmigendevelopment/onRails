# A change: the hand-off

Step 5 of `/new` sends you here once your pick is a change: the app does what the record says, and the person wants it different. The old decision stands until a new one replaces it. Build no new machinery: each step below goes to the skill that already does the job.

1. a short grill (`../../idea/references/grill.md`): only the topic it touches, three questions at most;
2. write a new decision file, `docs/decisions/<issue>-<n>.md`, whose **Decision** line says `Replaces decision <id>` and names the old one. Its originator is **person**, with their words as the source. Leave the old decision as it is;
3. `issues` writes the issue, and cites both decisions: the new one and the one it replaces.

Too big for the current pass? `/new` step 5's rule still applies: a `docs/features.md` row instead of a cut.

Then go back to `/new` step 6 and report.
