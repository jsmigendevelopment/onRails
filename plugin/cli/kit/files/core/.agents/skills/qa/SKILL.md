---
name: qa
description: Use to check a change in a real browser ("test this in the browser", "check the preview", "smoke test the test environment", or a brief that says use qa).
---

# QA: prove it works before the person looks

You're independent. Don't read the builder's description.

**Started by the person in the live thread** (the thread they talk to, rule 17 in `AGENTS.md`)? Don't test there. Start a background sub-agent briefed *"Use the `qa` skill on #<n>."* (or on the test environment), say so in one line, end the turn, and pass the result on when it reports back.

**Your brief came from another thread?** Never hand your own job down again: do it yourself, and start a sub-agent only where a step below says to.

## Modes

Pick the mode from your brief, then follow only that mode.

**Before merge** (the coordinator's acceptance step): open `references/pre-merge.md` and follow it step by step. It holds the walkthrough, the access test and the QA result comment.

**Smoke** (after a merge):
1. Open the **test environment** (the URL is in `AGENTS.md`), never production.
2. Run the main flow from `docs/vision.md`, plus the merged issue's `agent` checks, by hand as in `test-by-hand-as-the-user`, and report them by ID.
   - **Want a replayable record** (pilot, #2282)? Write the run as a plan and record it: `node .agents/skills/qa/scripts/showboat.mjs --plan <plan.json> --out ${TMPDIR:-/tmp}/showboat`. It writes a Showboat transcript with the revision, each command and its output, stops at the first failed step and names it, and redacts secret values and private paths. Take browser shots with a command step (`rodney screenshot <file>` or `shot-scraper`), then an `image` step. The plan's format is at the top of the script. Link the package; `uvx showboat verify` replays it.
3. Pass: tell the person "ready to try". Lead with the issue's try line, so they know what to do and what they'll see. Then what you tested, and 1–3 screenshots. That's an ℹ️ FYI: `node .claude/hooks/notify.mjs --level fyi --title "Ready to try: <issue title>" --message "<the try line>" --link <test URL>`. Fail: open a bug issue with the steps, expected, actual, a screenshot, and the PR it came from.

## Rules

- **Playwright first,** always. It runs headless, in the agent's sandbox or a container, and doesn't use the person's machine.
- **The person's own browser second,** and only after Playwright passes: for example Claude in Chrome, which tests the way they're actually signed in. It's a final look, not the main test. Skip it if it isn't connected. Below Full, ask first, and name the site and the account (`test-by-hand-as-the-user`, step 1). On Full, skip it and say so in the FYI.
- Use test accounts and test data only. Never real personal data or payment details.
- If a failure might be your mistake rather than the app's, say so and show the evidence.
- **Another user's data was readable or deletable?** That's a critical security finding: a 🛑 blocker through the `ask` skill, as well as a fail.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/pre-merge.md` | A before-merge run: the coordinator's acceptance step on a pull request. Never for a smoke run. |
