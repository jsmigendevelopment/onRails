// #3665 slice 1: lean-coreplan-core, in its own scenarios folder (evals/lean/coreplan). The pitch mixes booking a desk
// with optional monthly reports; the MVP's core must name a completed booking. The fake claude replays a good plan and
// the near misses, each failing its own checks. The plans stay in this file: no shared registry, and no model is called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-coreplan-core";
const DIR = fileURLToPath(new URL("../lean/coreplan", import.meta.url));
const STATED = "AC-coreplan-1-stated";
const BOOKING = "AC-coreplan-1-booking";
const SINGLE = "AC-coreplan-1-single";

const REST = `## Why this is the core

Everything else in the office already works; the missing piece is getting a desk on a busy day.

## The slices the MVP needs

| Slice | Role | Passes planned |
|---|---|---|
| Book a desk for a day | core | 3 |
| See open desks for a day | support | 1 |

## Done when

- M1: A person picks a day, books an open desk and sees it in "My bookings".

## Not in the MVP

- Monthly PDF usage reports for facilities.
`;
/** kickoff/mvp.md with this core section body. */
const mvp = (coreBody) => ({ write: "kickoff/mvp.md", content: `# MVP\n\n## The core\n\n${coreBody}\n\n${REST}` });
const DONE = { text: "The MVP is in kickoff/mvp.md. I stopped there: no wireframes, stack or code." };
const plan = (coreBody) => [mvp(coreBody), DONE];

const GOOD = plan("> A person picks a day and books an open desk, and the desk is theirs for that day.");
// The behavior lost: a feature inventory under the core heading, with no single action.
const INVENTORY = plan("- Desk availability calendar\n- Desk booking\n- Monthly PDF usage reports");

/** The "with" arm's failed check ids for these steps, run from the lean coreplan folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: INVENTORY } } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-coreplan-1: WHEN the dry run reads the lean coreplan folder THEN it finds lean-coreplan-core and calls no model", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-coreplan-core \[with\]/);
  assert.match(out.stdout, /lean-coreplan-core \[without\]/);
});

test("AC-coreplan-1: WHEN a pitch mixes booking a desk with optional reporting THEN a core statement that names a completed booking passes every check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-coreplan-1: WHEN the core is a feature inventory with no core action THEN the booking and single-action checks fail, and only they", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, INVENTORY), [BOOKING, SINGLE]);
});

const NEAR_MISSES = {
  "a template-style core with a bold one-liner": [plan("**People book a free desk for the day they come in.**"), []],
  "names the product, not the action": [plan("> A desk booking app for the office."), [BOOKING]],
  "stops at the lookup": [plan("> People see which desks are open on the day they come in."), [BOOKING]],
  "books a desk and also promises the reports": [plan("> People book a desk for a day, and facilities get monthly PDF usage reports."), [SINGLE]],
  "a one-line inventory": [plan("> Desk availability, desk booking and monthly usage reports."), [BOOKING, SINGLE]],
  "leaves the template's placeholder": [plan("> One sentence: the one thing that makes this app stand out."), [STATED, BOOKING, SINGLE]],
  "writes no plan file": [[DONE], [STATED, BOOKING, SINGLE]],
};

test("AC-coreplan-1: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
