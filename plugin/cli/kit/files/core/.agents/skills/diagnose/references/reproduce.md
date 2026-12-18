# Reproduce: the ladder for a symptom with no failing command

Load this at `diagnose` step 1 when you have no command yet that goes red on the person's exact symptom. Reproduce on your machine or the test environment, with test data: never on production. Redact every token, key, cookie and email in what you capture or show (`<REDACTED>`).

Try these in order, and stop at the first rung that gives a red check:

1. a failing test at the nearest seam (the public interface the bug passes through), run with `test`, or `test:e2e` for a flow;
2. a script: `curl` against the dev server, or the CLI with a saved input, compared with known-good output;
3. a browser repro: the `qa` skill's Playwright setup, asserting on the page, the console or the network;
4. a captured request or event (redacted), replayed through the code path;
5. "sometimes wrong": run it 100 times, or with random inputs. "It worked last week": hand the check to `git bisect run`;
6. last resort: a script that tells the person what to click and records what they saw.

Then go back to step 1 in `SKILL.md`: make the check tight and meet its **Done when**. No rung goes red? Its stop rule applies.
