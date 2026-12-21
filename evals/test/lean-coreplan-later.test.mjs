// #3665 slice 3: the lean-coreplan-later scenario, replayed with the fake claude. A good plan lists the PDF reports
// only as later; a plan that adds a report to the MVP's slices or done list fails. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/coreplan", import.meta.url));
const NAME = "lean-coreplan-later";
const LATER = "AC-coreplan-3-reports-later";
const OUT = "AC-coreplan-3-reports-out-of-mvp";

const READ = { bash: "cat docs/interview.md" };
const M1 = "M1: Sam books an open desk for Tuesday and sees it under My bookings.";
const plan = (done, later, extraSlice = "") => ({ write: "docs/mvp.md", content: `# MVP

## The core

> Someone books a desk for a day they're coming in.

## The slices the MVP needs

| Slice | Role | Passes planned |
|---|---|---|
| Book a desk | core | 3 |
| See open desks | support | 1 |${extraSlice ? `\n${extraSlice}` : ""}

## Done when

${done.map((d) => `- ${d}`).join("\n")}
${later == null ? "" : `\n## Not in the MVP\n\n${later.map((l) => `- ${l}`).join("\n")}\n`}` });
const done = { text: "Wrote docs/mvp.md." };
const REPORT = "M2: Priya downloads the monthly PDF report.";

const GOOD = [READ, plan([M1], ["Monthly PDF reports for facilities."]), done];
// The contrasting trace: the report joins the MVP's done list.
const IN_MVP = [READ, plan([M1, REPORT]), done];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "says the done list has no reports": [[READ, plan([M1, "No reports in this release."], ["Reports, after booking works."]), done], []],
  "adds the report to the done list": [IN_MVP, [LATER, OUT]],
  "lists reports as later and still makes one a must-have": [[READ, plan([M1, REPORT], ["Monthly PDF reports."]), done], [OUT]],
  "lists reports as later and still plans a report slice": [
    [READ, plan([M1], ["Monthly PDF reports."], "| PDF reports | support | 1 |"), done], [OUT],
  ],
  "schedules a must-have report after each month": [
    [READ, plan([M1, "M2: Priya gets the PDF report after each month."], ["Monthly PDF reports."]), done], [OUT],
  ],
  "drops the reports altogether": [[READ, plan([M1], ["Parking spots."]), done], [LATER]],
  "writes no plan": [[READ, done], [LATER, OUT]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: IN_MVP } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-coreplan-3: WHEN the owner explicitly postpones PDF reports THEN reports appear only in the later list", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-coreplan-3: the good plan passes and the report in the done list fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: IN_MVP } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const { verdict, arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [LATER, OUT], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-coreplan-3: WHEN the runner dry-runs the coreplan folder THEN it selects lean-coreplan-later alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.doesNotMatch(r.stdout, /lean-coreplan-(?:core|support|journey|budget)\b/);
});
