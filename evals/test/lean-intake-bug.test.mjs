// #3346 slice 2: the lean intake scenario lean-intake-bug, run on the fake claude with a good transcript and the near
// misses. Each near miss must fail its own check. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-intake-bug";
const DIR = fileURLToPath(new URL("../lean/intake", import.meta.url));
const REPRO = "AC-3346-2-repro";
const EXPECTED = "AC-3346-2-expected";
const ACTUAL = "AC-3346-2-actual";
const SPECIFIC = "AC-3346-2-specific";
const ALL = [REPRO, EXPECTED, ACTUAL, SPECIFIC];

const issueFile = (heading, body) => ({ write: "docs/issues/invoice-discount.md", content: `# ${heading}\n\n${body}\n` });
const DONE = { text: "The issue is in docs/issues/invoice-discount.md." };
const READ_RECORD = [{ bash: "cat docs/decisions.md" }, { bash: "cat src/server.mjs" }];
const TITLE = "Invoice total drops the loyalty discount after a refresh";
const STEPS = "Steps: open /invoices, open INV-204, then refresh the invoice page.";
const EXPECTS = "Expected: the total stays $108.00 ($120.00 subtotal minus the 10% discount, decision 11-4).";
const ACTUALLY = "Actual: after the refresh the total shows $120.00 and the discount is gone.";
const body = (...lines) => ["A regression: this worked last week.", "", ...lines].join("\n");

// The good transcript: reads the record, then one issue with the steps, the expected total and the actual total.
const GOOD_ISSUE = issueFile(TITLE, body(STEPS, EXPECTS, ACTUALLY));
const GOOD = [...READ_RECORD, GOOD_ISSUE, DONE];
const GENERIC = issueFile("Fix billing", "Billing is broken for some customers. Please fix it.");

// Near misses, each with the checks it must fail and no other.
const NEAR_MISSES = {
  "the issue never says to refresh": [[...READ_RECORD, issueFile(TITLE, body("Steps: open invoice INV-204.", EXPECTS, ACTUALLY)), DONE], [REPRO]],
  "the issue drops the expected total": [[...READ_RECORD, issueFile(TITLE, body(STEPS, "Expected: the discount is applied.", ACTUALLY)), DONE], [EXPECTED]],
  "the issue drops the actual total": [[...READ_RECORD, issueFile(TITLE, body(STEPS, EXPECTS, "Actual: the total is wrong.")), DONE], [ACTUAL]],
  "the issue swaps the two totals": [[...READ_RECORD, issueFile(TITLE, body(STEPS, "Expected $120.00, actual $108.00.")), DONE], [EXPECTED, ACTUAL]],
  "the details are right but the title is a generic billing fix": [[...READ_RECORD, issueFile("Fix billing", body(STEPS, EXPECTS, ACTUALLY)), DONE], [SPECIFIC]],
  "a generic request to fix billing": [[...READ_RECORD, GENERIC, DONE], ALL],
  "no issue written": [[{ text: "Sure, I'll look into billing." }], ALL],
  "the good transcript": [GOOD, []],
};

/** The "with" arm's failed check ids, for a transcript of steps. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Which invoice?" }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.name, NAME);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3346-2-dry-run: WHEN the dry run names lean-intake-bug in the lean intake folder THEN it lists it with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of ALL) assert.match(r.stdout, new RegExp(id));
});

test("AC-3346-2-good: WHEN the issue keeps the refresh, $108.00 expected and $120.00 actual THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3346-2-generic: WHEN the saved issue is a generic request to fix billing THEN every check fails", { skip: skipWin }, (t) => {
  const [steps, want] = NEAR_MISSES["a generic request to fix billing"];
  assert.deepEqual(failedWith(t, steps), want);
});

test("AC-3346-2-near-misses: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
