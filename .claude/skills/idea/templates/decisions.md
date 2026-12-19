# Decisions

Record each decision the moment it's made, signed off by the PM or CTO session that made it. Builders never decide and never ask the owner: a builder asks the PM (the session that dispatched it) and waits.

- **During the kickoff** (one session, before the build loop): add a row to the table below. Its Originator cell ends with `· Signed off: PM <session>` or `· Signed off: CTO <session>`.
- **After the kickoff,** never add a row: parallel pull requests would pick the same number and clash. Write `docs/decisions/<issue>-<n>.md`: `<issue>` is the issue it was made for, `<n>` counts from 1 within it. It starts with `# Decision <id>`, then one line each for **Date**, **Decision**, **Options considered**, **Why** and **Originator** (`person`, `default` or `AI pick, not reviewed`). The last line is `- **Signed off:** PM <session>` or `- **Signed off:** CTO <session>`. Cite it as `decision <issue>-<n>`; table rows stay `decision <n>`.
- Never delete a row or a file. If a decision changes, write a new one that says `Replaces decision <id>`, and leave the old one as it is.

| # | Date | Decision | Options considered | Why | Chosen or default | Originator |
|---|---|---|---|---|---|---|
| 1 |  |  |  |  | chosen / default | person / default / AI / AI pick, approved at review / changed at review (labels: `idea`'s `references/grill.md`, "Keep the record") |
