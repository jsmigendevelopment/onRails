# After a merge: the smoke run

For a smoke run on the test environment only; a before-merge run never loads this file.

1. Open the **test environment** (the URL is in `AGENTS.md`), never production.
2. Run the main flow from `docs/vision.md`, plus the merged issue's `agent` checks, by hand as in `test-by-hand-as-the-user`. Report each by ID.
   - **Replayable record** (pilot, #2282): write the run as a plan (format at the top of the script), then `node .agents/skills/qa/scripts/showboat.mjs --plan <plan.json> --out ${TMPDIR:-/tmp}/showboat`. It records the revision and each command with its output, stops at the first failed step and names it, and redacts secrets and private paths. For a browser shot, add a command step (`rodney screenshot <file>` or `shot-scraper`), then an `image` step. Link the package; `uvx showboat verify` replays it.
3. Pass: tell the person "ready to try". Lead with the issue's try line (what to do, what they'll see), then what you tested and 1–3 screenshots, as an ℹ️ FYI: `node .claude/hooks/notify.mjs --level fyi --title "Ready to try: <issue title>" --message "<the try line>" --link <test URL>`. Fail: open a bug issue with the steps, expected, actual, a screenshot, and the PR it came from.
