# Decisions

The PM or CTO session that makes a decision records it at once and signs it off. Builders never decide or ask the owner: they ask the PM that dispatched them and wait.

- **Kickoff** (one session, before the build loop): add a row below, cited `decision <n>`. Its Originator cell ends with `· Signed off: PM <session>` or `· Signed off: CTO <session>`.
- **After kickoff,** never add a row: parallel PRs would clash on the number. Write `docs/decisions/<issue>-<n>.md` (the issue it's for; `<n>` counts from 1 within it), cited `decision <issue>-<n>`: `# Decision <id>`, then one line each for **Date**, **Decision**, **Options considered**, **Why** and **Originator** (`person`, `default` or `AI pick, not reviewed`), last `- **Signed off:** PM <session>` or `- **Signed off:** CTO <session>`.
- Never delete a row or file. To change a decision, write a new one saying `Replaces decision <id>` and leave the old one as it is.

| # | Date | Decision | Options considered | Why | Chosen or default | Originator |
|---|---|---|---|---|---|---|
| 1 |  |  |  |  | chosen / default | person / default / AI / AI pick, approved at review / changed at review (labels: `idea`'s `references/grill.md`, "Keep the record") |
