# Selection example: the convention for stored times (Go)

A reading example for a returning worker who has already loaded the build entry and knows the Go guide's "Find a rule" lookup. It is a replay estimate, never live evidence, and it changes no required read.

**Task.** A reviewer is checking the timestamp in a response against storage. Find the time rule.

**Answer.** An instant is a `time.Time` in UTC. It is stored as `timestamptz`, never `timestamp`, and the API sends it as RFC 3339 with a `Z`. That is its representation. Display is separate: times are shown in the user's zone at the edge, in the web app. The server converts with `t.In(loc)` only for what it sends itself, such as an email. Calendar dates and wall-clock times with a zone are other types, never mixed with instants.

**Source.** `build/references/app-conventions-go.md` in both skill mirrors (`.agents/skills` and `.claude/skills`), from the heading `## 11. Time` to the line before the next `## ` heading. The passage keeps the section's conditions and stop rules ("never mixed", "Never parse an ambiguous string", "only for what it sends itself") and its **Why** line. It leaves out the guide's intro, the lookup and every other section.

**Replay.** `selection.mjs` finds the passage by that heading in the current file, writes two structured synthetic Read calls (the bounded passage read, and one whole-file read as the control) and prices both with `scripts/lean/read-lines.mjs`. Byte counts come from the current files at run time:

```sh
node scripts/lean/examples/selection-go-time/selection.mjs          # table
node scripts/lean/examples/selection-go-time/selection.mjs --json   # numbers
```

Test: `node --test cli/test/lean-selection-go-time.test.mjs`.
