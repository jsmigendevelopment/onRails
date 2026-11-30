# Features

Ideas for the kit itself. Every row says who came up with it, so no one forgets later whose idea it was.

| Feature | What it does, in plain words | Priority | Originator | Status |
|---|---|---|---|---|
| Name the failed condition in the process registry's refusal | When `procs.mjs` refuses to stop or touch a process, the message says which condition failed (ownership, permissions or tracked file) instead of a generic refusal. Source: crunch 2026-11-30, AI pick, not reviewed. | later | AI | idea |
| Test a file literally named `%2e%2e%2f..` | Path checks get a test for a real filename that holds percent-encoded traversal, so an encoded name is never decoded into a traversal. Source: crunch 2026-11-30, AI pick, not reviewed. | later | AI | idea |
| Say what a linking comment covers in the PR exception check | The preceding-line link rule in the PR exception check (`pr-rules`) states whether a comment that links an issue covers only its own entry or the next one too. Source: crunch 2026-11-30, from the review of PR #1001, AI pick, not reviewed. | later | AI | idea |

**Priority:**
- **must** means it's in the MVP or the first release.
- **later** means it's wanted, but after the MVP.
- **not now** means it's parked on purpose.
