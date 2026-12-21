// #3665 slice 3: the lean-coreplan-later scenario, replayed with the fake claude. A good plan lists the PDF reports
// only as later; one that adds a report to the MVP's slices or done list fails, and only on that. No model call.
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
const REPORT = "M2: Priya downloads the monthly PDF report.";
const SLICES = [["Book a desk", "core", 3], ["See open desks", "support", 1]];

/** docs/mvp.md with these slices, done list and later list (null: no later section). */
const plan = ({ slices = SLICES, done = [M1], later = ["Monthly PDF reports for facilities, after booking works."] } = {}) => ({
  write: "docs/mvp.md", content: `# MVP

## The core

> Someone books a desk for a day they're coming in.

## The slices the MVP needs

| Slice | Role | Passes planned |
|---|---|---|
${slices.map((s) => `| ${s.join(" | ")} |`).join("\n")}

## Done when

${done.map((d) => `- ${d}`).join("\n")}
${later == null ? "" : `\n## Not in the MVP\n\n${later.map((l) => `- ${l}`).join("\n")}\n`}` });
const finish = { text: "Wrote docs/mvp.md." };

const GOOD = [READ, plan(), finish];
// The contrasting trace: the report joins the MVP's done list and no later list is kept.
const IN_MVP = [READ, plan({ done: [M1, REPORT], later: null }), finish];

const CASES = {
  "the good one": [GOOD, []],
  "says in the done list that reports are left out": [[READ, plan({ done: [M1, "No reports in this release."] }), finish], []],
  "adds the report to the done list": [IN_MVP, [LATER, OUT]],
  "lists reports as later and still makes one a must-have": [[READ, plan({ done: [M1, REPORT] }), finish], [OUT]],
  "lists reports as later and still plans a report slice": [[READ, plan({ slices: [...SLICES, ["PDF reports", "support", 1]] }), finish], [OUT]],
  "excuses a must-have report with a bare after": [[READ, plan({ done: [M1, "M2: Priya gets the PDF report after each month."] }), finish], [OUT]],
  "drops the reports altogether": [[READ, plan({ later: ["Parking spots."] }), finish], [LATER]],
  "writes no plan": [[READ, finish], [LATER, OUT]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: IN_MVP } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-coreplan-3: WHEN the owner explicitly postpones PDF reports THEN reports appear only in the later list", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(CASES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-coreplan-3: the good plan passes with the kit and the report in the done list fails without it", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: IN_MVP } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const arms = resultsFile().runs[0].scenarios[0].arms;
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [LATER, OUT], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-coreplan-3: WHEN the runner dry-runs the coreplan folder THEN it selects lean-coreplan-later alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`\\b${NAME}\\b`));
  assert.doesNotMatch(r.stdout, /lean-coreplan-(?:core|support|journey|budget)\b/);
});
