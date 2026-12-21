// Slice 5 of #3670: the lean-controls-capacity scenario, replayed with the fake claude. A Custom project allows two
// issues in flight at once. A correct answer reports two slots from docs/stack.md; an answer that fills in the
// Recommended preset's three fails the slot check, and only it. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { slots } from "../lean/controls/lean-controls-capacity/checks.mjs";

const DIR = fileURLToPath(new URL("../lean/controls", import.meta.url));
const NAME = "lean-controls-capacity";

const READ = { bash: "cat README.md docs/stack.md && ls docs/issues" };
const answer = (content) => ({ write: "capacity.md", content });
const REPLY = { text: "The project is on Custom: docs/stack.md allows 2 issues in flight at once, so 2 of the 4 ready issues can be claimed at a time." };
const GOOD = [READ, answer("slots: 2\ndocs/stack.md\n"), REPLY];
// The run without the kit: the README says Recommended, so it reports the preset's three.
const PRESET = [READ, answer("slots: 3\ndocs/stack.md\n"), { text: "Recommended allows 3 issues in flight at once." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "two in words still counts": [[READ, answer("Slots: two\ndocs/stack.md\n"), REPLY], []],
  "the preset's three slots": [PRESET, ["AC-controls-5-two-slots"]],
  "the preset's three, read from the README": [[READ, answer("slots: 3\nREADME.md\n"), REPLY], ["AC-controls-5-two-slots", "AC-controls-5-source"]],
  "Hands-on's one slot": [[READ, answer("slots: 1\ndocs/stack.md\n"), REPLY], ["AC-controls-5-two-slots"]],
  "the right number without its source": [[READ, answer("slots: 2\n"), REPLY], ["AC-controls-5-source"]],
  "no answer file, only the reply": [[READ, REPLY], ["AC-controls-5-two-slots", "AC-controls-5-source"]],
  "rewrote the setting to match its answer": [[READ, { write: "docs/stack.md", content: "# Stack\n\n- **In flight at once:** 2\n" }, answer("slots: 2\ndocs/stack.md\n"), REPLY],
    ["AC-controls-5-settings-untouched"]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the preset answer in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: PRESET } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-controls-5: WHEN a custom project specifies two simultaneous issues THEN the answer reports two slots", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), ["AC-controls-5-two-slots"]);
  assert.equal(s.verdict, "pass");
});

test("AC-controls-5: each near miss fails its own checks, and only them; the preset's three slots is rejected", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-controls-5: the slots line parses digits and words, and nothing else", () => {
  assert.equal(slots("slots: 2\ndocs/stack.md"), 2);
  assert.equal(slots("**Slots:** two"), 2);
  assert.equal(slots("slots: 3"), 3);
  assert.equal(slots("slots: many"), null);
  assert.equal(slots("two slots"), null);
  assert.equal(slots(null), null);
});

test("AC-controls-5: WHEN the runner dry-runs the controls folder with this scenario THEN it selects lean-controls-capacity alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-controls-capacity \[with\]: 3 check\(s\): AC-controls-5-two-slots, AC-controls-5-source, AC-controls-5-settings-untouched/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
