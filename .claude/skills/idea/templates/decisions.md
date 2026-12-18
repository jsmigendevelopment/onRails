# Decisions

Record each decision the moment it's made.

- **During the kickoff** (one session, before the build loop): add a row to the table below. Builders never ask the owner for a row either: its Originator cell ends with `· Signed off: PM <session>` or `· Signed off: CTO <session>`, the session that made it.
- **After the kickoff,** a decision is its own file, `docs/decisions/<issue>-<n>.md`: `<issue>` is the issue it was made for, `<n>` counts from 1 within it. Never add a row to the table then: parallel pull requests would pick the same number and clash. The file starts with `# Decision <id>`, then one line each for **Date**, **Decision**, **Options considered**, **Why**, **Originator** (`person`, `default` or `AI pick, not reviewed`) and the PM or CTO session that made it. Builders never ask the owner and never decide: the last line is `- **Signed off:** PM <session>` or `- **Signed off:** CTO <session>`, and a builder asks the PM (the session that dispatched it) and waits. Cite it as `decision <issue>-<n>`; table rows stay `decision <n>`.
- Never delete a row or a file. If a decision changes, write a new one that says `Replaces decision <id>`, and leave the old one as it is.

| # | Date | Decision | Options considered | Why | Chosen or default | Originator |
|---|---|---|---|---|---|---|
| 1 |  |  |  |  | chosen / default | person / default / AI / AI pick, approved at review / changed at review (labels: `idea`'s `references/grill.md`, "Keep the record") |
