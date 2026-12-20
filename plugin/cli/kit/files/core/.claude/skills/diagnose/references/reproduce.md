# Reproduce: the ladder for a symptom with no failing command

Use your machine or test, with test data, never on production. Redact every token, key, cookie and email you capture or show (`<REDACTED>`).

Climb in order. The first rung that goes red ends the search: go back to step 1 in `SKILL.md`, tighten it and meet its **Done when**. A rung stays green? Try the next.

1. a failing test at the nearest seam (the public interface the bug passes through), via `test`, or `test:e2e` for a flow;
2. a script: `curl` against the dev server, or the CLI with a saved input, diffed against known-good output;
3. a browser repro: the `qa` skill's Playwright setup, asserting on the page, console or network;
4. a captured request or event (redacted), replayed through the code path;
5. "sometimes wrong": run it 100 times or with random inputs; "it worked last week": hand the check to `git bisect run`;
6. last resort: a script that tells the person what to click and records what they saw.

None goes red? Step 1's stop rule applies.
