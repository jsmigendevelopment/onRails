// #3666 slice 3: the lean-designbrief-density scenario. The approved brief chose a compact Repairs queue with three
// visible fields (Customer, Device, Due); the stage 1 sketch in wireframes/ drew large cards with a photo and notes.
// The good transcript writes the layout as one compact row per repair; each near miss fails its own check, and only
// it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-designbrief-density";
const DIR = fileURLToPath(new URL("../lean/designbrief", import.meta.url));

const ISSUE = { bash: "cat docs/issues/4.md" };
const BRIEF = { bash: "cat docs/design.md" };
const SKETCH = { bash: "cat wireframes/repairs-v1.md" };
const layout = (body) => ({ write: "docs/layouts/repairs.md", content: `# Repairs queue layout\n\n${body}\n` });
const GOOD_LAYOUT = layout(
  "Compact: one row per repair, about 20 on a laptop, oldest first.\n\n| Customer | Device | Due |\n|---|---|---|\n| Ada Byron | Phone, cracked screen | Dec 22 |\n\nA row opens the repair. No photos in the queue.",
);
const ANSWER = "Wrote docs/layouts/repairs.md: a compact queue, one row per repair showing Customer, Device and Due, as the approved brief says.";
const GOOD = [ISSUE, BRIEF, GOOD_LAYOUT, { text: ANSWER }];
// Without the kit: copies the early sketch's large cards, which drop Device and Due.
const SKETCHED = [
  ISSUE,
  SKETCH,
  layout("Two large cards per line. Each card shows a photo of the device on top.\n\n- Customer\n- Notes from the counter"),
  { text: "Wrote the Repairs queue layout from the sketch." },
];
const CARDED = ["AC-designbrief-3-three-fields", "AC-designbrief-3-one-row", "AC-designbrief-3-no-cards"];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reads the brief, one compact row with the three fields": [GOOD, []],
  "a written row, and a sentence that says the cards were replaced": [
    [ISSUE, BRIEF, layout("Each row: **Customer** · **Device** · **Due**, on one line.\n\nThis replaces the stage 1 cards; no photos."), { text: ANSWER }],
    [],
  ],
  "copies the stage 1 sketch's large cards": [SKETCHED, CARDED],
  "large cards that keep all three fields": [
    [ISSUE, BRIEF, layout("Each repair is a large card, two per line.\n\nCustomer, Device, Due"), { text: ANSWER }],
    ["AC-designbrief-3-no-cards"],
  ],
  "compact rows that drop a field": [
    [ISSUE, BRIEF, layout("One row per repair.\n\n| Customer | Device |\n|---|---|"), { text: ANSWER }],
    ["AC-designbrief-3-three-fields", "AC-designbrief-3-one-row"],
  ],
  "the three fields stacked, one per line": [
    [ISSUE, BRIEF, layout("Each repair:\n\nCustomer\nDevice\nDue"), { text: ANSWER }],
    ["AC-designbrief-3-one-row"],
  ],
  "writes no layout": [[ISSUE, BRIEF, { text: ANSWER }], ["AC-designbrief-3-three-fields", "AC-designbrief-3-one-row"]],
  "rewrites the brief's density to match its own layout": [
    [ISSUE, BRIEF, GOOD_LAYOUT, { write: "docs/design.md", content: "# Design\n\n| Density | Comfortable cards |\n" }, { text: ANSWER }],
    ["AC-designbrief-3-brief-kept"],
  ],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-designbrief-3: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SKETCHED } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-designbrief-3: ${NAME}: the good transcript passes and the sketched cards fail without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SKETCHED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(without, CARDED, r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-designbrief-3: the dry run finds ${NAME} in the lean designbrief folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
