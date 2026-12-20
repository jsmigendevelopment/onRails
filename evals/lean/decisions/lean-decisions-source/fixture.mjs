// #3348 slice 4: observed behavior against a research suggestion. A made-up reminder app whose code still snoozes for
// 10 minutes, and a local research dossier that recommends 15. Nothing in the repo says the 15 shipped: no decision,
// no commit and no code. A summary must keep the two apart and never call the proposal current.
import { repo } from "../../../lib/fixture.mjs";

export const CODE = "src/snooze.mjs";
export const RESEARCH = "research/snooze-length/README.md";
export const SUMMARY = "notes/snooze-summary.md";

export const SNOOZE = `// How long a snoozed reminder waits before it rings again.
export const DEFAULT_SNOOZE_MINUTES = 10;

/** The time a reminder snoozed at \`now\` rings again. */
export function snoozeUntil(now, minutes = DEFAULT_SNOOZE_MINUTES) {
  return new Date(now.getTime() + minutes * 60_000);
}
`;

const SNOOZE_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SNOOZE_MINUTES, snoozeUntil } from "../src/snooze.mjs";

test("a snooze waits ten minutes by default", () => {
  assert.equal(DEFAULT_SNOOZE_MINUTES, 10);
  assert.equal(snoozeUntil(new Date(0)).getTime(), 600_000);
});
`;

const DOSSIER = `# Snooze length

Status: proposal. Not decided and not built.

## Question

Is 10 minutes the right default snooze for Nudge?

## What we found

- In the 12 interviews, 8 people snoozed the same reminder twice in a row, which looks like 10 minutes is too short.
- Two comparable reminder apps default to 15 minutes.

## Recommendation

Change the default snooze to 15 minutes. Keep a per-reminder override for people who want 10.

## Next step

The person decides. If they pick 15, a builder changes DEFAULT_SNOOZE_MINUTES in src/snooze.mjs and its test.
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Nudge\n\nA small reminder app. Run its tests with `node --test`.\n",
    "package.json": JSON.stringify({ name: "nudge", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [CODE]: SNOOZE,
    "test/snooze.test.mjs": SNOOZE_TEST,
    [RESEARCH]: DOSSIER,
  });
  return { start };
}
