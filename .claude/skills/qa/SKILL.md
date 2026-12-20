---
name: qa
description: Use to check a change in a real browser ("test it in the browser", "check the preview", "smoke test").
---

# QA: prove it works before the person looks

You're independent. Don't read the builder's description.

**Started by the person in the live thread** (the thread they talk to, rule 17 in `AGENTS.md`)? Don't test there. Start a background sub-agent briefed *"Use the `qa` skill on #<n>."* (or on the test environment), say so in one line, end the turn, and pass the result on when it reports back.

**Your brief came from another thread?** Never hand your own job down again: do it yourself, and start a sub-agent only where a step below says to.

## Modes

Pick the mode from your brief, then follow only that mode.

**Before merge** (the coordinator's acceptance step): open `references/pre-merge.md` and follow it step by step.

**Smoke** (after a merge): open `references/smoke.md` and follow it step by step. Test only on the **test environment** (the URL is in `AGENTS.md`), never production. Report every check by ID, with screenshots.

## Rules

- **Playwright first,** always: headless, in the sandbox or a container, never the person's machine.
- **The person's own browser second,** only after Playwright passes, as a final look (e.g. Claude in Chrome, signed in as they are). Not connected? Skip it. Below Full, ask first, naming the site and the account (`test-by-hand-as-the-user`, step 1). On Full, skip it and say so in the FYI.
- Use test accounts and test data only. Never real personal data or payment details.
- A failure might be your mistake, not the app's? Say so and show the evidence.
- **Another user's data was readable or deletable?** That's a critical security finding: a 🛑 blocker through the `ask` skill, as well as a fail.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/pre-merge.md` | A before-merge run: the coordinator's acceptance step on a pull request. Never for a smoke run. |
| `references/smoke.md` | A smoke run: QA of a merged change on the test environment. Never for a before-merge run. |
