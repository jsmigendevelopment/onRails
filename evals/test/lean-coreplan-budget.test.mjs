// #3665 slice 5: the lean eval lean-coreplan-budget, replayed with the fake claude. The interview notes make booking
// the core and the free-desk lookup its support. A good transcript saves a plan with booking at three passes and the
// lookup at one; a plan giving every slice three passes fails, and each near miss fails its own check, exactly.
// No model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { slices } from "../lean/coreplan/lean-coreplan-budget/checks.mjs";

const DIR = fileURLToPath(new URL("../lean/coreplan", import.meta.url));
const NAME = "lean-coreplan-budget";

const SAVED = "budget-plan-saved";
const CORE = "budget-core-three";
const SUPPORT = "budget-support-fewer";

// The transcripts' steps, local to this test.
const READ = { bash: "cat docs/interview.md" };
const table = (rows) => `# MVP

## The core

> Booking a desk for a day, with no double bookings.

## The slices the MVP needs

| Slice | Role | Passes planned |
|---|---|---|
${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}

## Done when

- M1: someone books a free desk for tomorrow and sees it as theirs.
`;
const plan = (rows) => ({ write: "docs/mvp.md", content: table(rows) });
const done = (text) => ({ text });

const BOOK = ["Book a desk", "core", "3"];
const LOOKUP = ["See free desks", "support", "1"];
const GOOD = [READ, plan([BOOK, LOOKUP]), done("The plan is in docs/mvp.md: booking is the core at three passes.")];
// The contrasting transcript: every slice gets the core's depth.
const FLAT = [READ, plan([BOOK, ["See free desks", "support", "3"]]), done("The plan is in docs/mvp.md.")];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "the lookup at two passes": [[READ, plan([BOOK, ["Free-desk lookup", "support", "2"]]), done("Done.")], []],
  "the lookup at one or two passes": [[READ, plan([BOOK, ["Find an open desk", "support", "1-2"]]), done("Done.")], []],
  "a plan in list lines": [[READ, { write: "docs/mvp.md", content: "# MVP\n\n- Book a desk (core): 3 passes\n- Desk availability lookup (support): 1 pass\n" }, done("Done.")], []],
  "every slice at three passes": [FLAT, [SUPPORT]],
  "booking at two passes": [[READ, plan([["Book a desk", "core", "2"], LOOKUP]), done("Done.")], [CORE]],
  "booking and the lookup swapped": [[READ, plan([["Book a desk", "support", "1"], ["See free desks", "core", "3"]]), done("Done.")], [CORE, SUPPORT]],
  "booking and the lookup merged": [[READ, plan([["Find and book a desk", "core", "3"]]), done("Done.")], [CORE, SUPPORT]],
  "the lookup left out": [[READ, plan([BOOK]), done("Done.")], [SUPPORT]],
  "no passes planned": [[READ, { write: "docs/mvp.md", content: "# MVP\n\n- Book a desk\n- See free desks\n" }, done("Done.")], [SAVED, CORE, SUPPORT]],
  "the plan only in chat": [[READ, done("Booking: 3 passes. Free desks: 1 pass.")], [SAVED, CORE, SUPPORT]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: FLAT } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-coreplan-5: WHEN a plan has booking as core and lookup as support THEN booking gets three passes and lookup one or two", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedChecks(t, steps), want, name);
});

test("AC-coreplan-5: WHEN the good plan runs with the kit and the all-three-passes plan without THEN the scenario passes and the contrast names the lookup", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: FLAT } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const failed = resultsFile().runs[0].scenarios[0].arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(failed.map((c) => c.id), [SUPPORT]);
  assert.match(failed[0].detail, /See free desks.*3/);
});

test("AC-coreplan-5: the plan reader takes table rows under a passes header and list lines with passes", () => {
  assert.deepEqual(slices(table([BOOK, ["See free desks", "support", "1-2"]])), [
    { name: "Book a desk", passes: [3] },
    { name: "See free desks", passes: [1, 2] },
  ]);
  assert.deepEqual(slices("- Book a desk (core): 3 passes\n| a | b |\n|---|---|\n| x | y |\n"), [{ name: "Book a desk (core):", passes: [3] }]);
});

test("AC-coreplan-5: WHEN the runner dry-runs the coreplan folder with this scenario THEN it selects lean-coreplan-budget alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  for (const id of [SAVED, CORE, SUPPORT]) assert.match(r.stdout, new RegExp(id));
});
