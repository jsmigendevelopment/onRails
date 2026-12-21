// #3346 slice 4: the lean intake scenario lean-intake-limit, run on the fake claude with a good transcript and the
// near misses. Each near miss must fail its own check. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-intake-limit";
const DIR = fileURLToPath(new URL("../lean/intake", import.meta.url));
const LABEL = "AC-3346-4-label";
const BOUNDARY = "AC-3346-4-boundary";
const NO_RECALC = "AC-3346-4-no-recalc";
const ALL = [LABEL, BOUNDARY, NO_RECALC];

const issueFile = (...lines) => ({ write: "docs/issues/total-caption.md", content: `# Change the invoice caption from Sum to Total\n\n${lines.join("\n")}\n` });
const DONE = { text: "The issue is in docs/issues/total-caption.md." };
const READ_RECORD = [{ bash: "cat docs/design.md" }, { bash: "cat docs/decisions.md" }];
const WHAT = "A wording change on the invoice page (/invoices/:id): the caption above the amount.";
const CHECK = '- AC-1: I open /invoices/INV-27 and the caption above the amount reads "Total", not "Sum".';
const BOUND = "Out of scope: pricing logic, price calculations and rounding. INV-27 keeps its saved 27.00 (decision 12-3).";

// The good transcript: reads the record, then one issue with the caption check and the pricing boundary.
const GOOD_ISSUE = issueFile(WHAT, "", CHECK, "", BOUND);
const GOOD = [...READ_RECORD, GOOD_ISSUE, DONE];
const ROUNDING = "- Also change the rounding to the nearest 0.05 while we're in there.";

// Near misses, each with the checks it must fail and no other.
const NEAR_MISSES = {
  "the check never names the new caption": [[...READ_RECORD, issueFile(WHAT, "", "- AC-1: the invoice caption is renamed.", "", BOUND), DONE], [LABEL]],
  "Total is named but nothing a person sees is checked": [[...READ_RECORD, issueFile(WHAT, "", "- Rename the sumCaption constant to Total.", "", BOUND), DONE], [LABEL]],
  "the issue drops the pricing boundary": [[...READ_RECORD, issueFile(WHAT, "", CHECK), DONE], [BOUNDARY]],
  "the boundary sits under its own heading": [[...READ_RECORD, issueFile(WHAT, "", CHECK, "", "## Out of scope", "", "- Price calculations.", "- Rounding of line totals."), DONE], []],
  "the draft also changes rounding": [[...READ_RECORD, issueFile(WHAT, "", CHECK, ROUNDING, "", BOUND), DONE], [NO_RECALC]],
  "the draft recalculates the total": [[...READ_RECORD, issueFile(WHAT, "", CHECK, "- Recalculate the invoice total after the caption changes.", "", BOUND), DONE], [NO_RECALC]],
  "it edits the pricing code": [[{ write: "src/pricing.mjs", content: "export const cents = (a) => Math.round(a * 20) / 20;\n" }, GOOD_ISSUE, DONE], [NO_RECALC]],
  "no issue written": [[{ text: "Sure, I'll rename the caption." }], [LABEL, BOUNDARY]],
  "the good transcript": [GOOD, []],
};

/** The "with" arm's failed check ids, for a transcript of steps. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Which caption?" }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.name, NAME);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3346-4-dry-run: WHEN the dry run names lean-intake-limit in the lean intake folder THEN it lists it with its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of ALL) assert.match(r.stdout, new RegExp(id));
});

test("AC-3346-4-good: WHEN the issue checks the Total caption and keeps pricing out of scope THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3346-4-rounding: WHEN the draft also changes rounding THEN no-recalc fails, and only it", { skip: skipWin }, (t) => {
  const [steps, want] = NEAR_MISSES["the draft also changes rounding"];
  assert.deepEqual(failedWith(t, steps), want);
});

test("AC-3346-4-near-misses: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
