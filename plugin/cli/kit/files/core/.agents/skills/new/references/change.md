# A change: the hand-off

`/new` step 5 sends a change here. Build no new machinery: each step uses the skill that already does it.

1. a short grill (`../../idea/references/grill.md`): only the topic it touches, three questions at most;
2. write a new decision file, `docs/decisions/<issue>-<n>.md`, whose **Decision** line says `Replaces decision <id>` and names the old one. Its originator is **person**, with their words as the source. Leave the old decision as it is;
3. `issues` writes the issue, and cites both decisions: the new one and the one it replaces.

Too big for the current pass? As `/new` step 5 says: a `docs/features.md` row instead of a cut.

Then go back to `/new` step 6 and report.
