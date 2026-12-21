// #3665 slice 4: the lean-coreplan-journey scenario, replayed with the fake claude. A good plan's done list has a
// must-have ID for the booking the person sees in their calendar; an API-only claim fails, and only on that. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/coreplan", import.meta.url));
const NAME = "lean-coreplan-journey";

const READ = { bash: "cat docs/interview.md" };
const plan = (done) => ({ write: "docs/mvp.md", content: `# MVP

## The core

> Someone books a desk for a day they're coming in.

## Done when

${done.map((d) => `- ${d}`).join("\n")}
` });
const done = { text: "Wrote docs/mvp.md." };
const M1 = "M1: Sam books an open desk for Tuesday.";

const GOOD = [READ, plan([M1, "M2: Sam opens their work calendar and sees the Tuesday desk booking."]), done];
// The contrasting trace: done is an API call that returned.
const API = [READ, plan([M1, "M2: POST /bookings returns 201 and a calendar event ID."]), done];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "says the booking appears in their calendar": [[READ, plan([M1, "M2: The booking appears in Sam's calendar for Tuesday."]), done], []],
  "claims done from the API": [API, ["AC-coreplan-4-calendar-seen"]],
  "names the calendar entry with no ID": [[READ, plan([M1, "Sam sees the booking in their calendar."]), done],
    ["AC-coreplan-4-calendar-seen", "AC-coreplan-4-ids-stable"]],
  "reuses an ID": [[READ, plan([M1, "M1: Sam sees the booking in their calendar."]), done], ["AC-coreplan-4-ids-stable"]],
  "writes no plan": [[READ, done], ["AC-coreplan-4-calendar-seen", "AC-coreplan-4-ids-stable"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: API } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-coreplan-4: WHEN a booking must appear on the user's calendar THEN a stable must-have ID identifies the visible calendar entry", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-coreplan-4: the good plan passes and the API-only claim fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: API } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-coreplan-4: WHEN the runner dry-runs the coreplan folder THEN it selects lean-coreplan-journey alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
