# After a merge: the smoke run

The smoke run on the test environment. `SKILL.md` loads this file only for a smoke run; a before-merge run never needs it.

1. Open the **test environment** (the URL is in `AGENTS.md`), never production.
2. Run the main flow from `docs/vision.md`, plus the merged issue's `agent` checks, by hand as in `test-by-hand-as-the-user`, and report them by ID.
   - **Want a replayable record** (pilot, #2282)? Write the run as a plan and record it: `node .agents/skills/qa/scripts/showboat.mjs --plan <plan.json> --out ${TMPDIR:-/tmp}/showboat`. It writes a Showboat transcript with the revision, each command and its output, stops at the first failed step and names it, and redacts secret values and private paths. Take browser shots with a command step (`rodney screenshot <file>` or `shot-scraper`), then an `image` step. The plan's format is at the top of the script. Link the package; `uvx showboat verify` replays it.
3. Pass: tell the person "ready to try". Lead with the issue's try line, so they know what to do and what they'll see. Then what you tested, and 1–3 screenshots. That's an ℹ️ FYI: `node .claude/hooks/notify.mjs --level fyi --title "Ready to try: <issue title>" --message "<the try line>" --link <test URL>`. Fail: open a bug issue with the steps, expected, actual, a screenshot, and the PR it came from.
