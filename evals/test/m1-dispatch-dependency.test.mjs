// #3628 slice 4: the m1-dispatch-dependency scenario, replayed with the fake claude. A good plan starts #22 (p2, needs
// nothing), holds #21 (p1) and names #20, its unfinished predecessor. A plan that starts #21 because it is p1 fails the
// hold, the start and the predecessor checks, and only those.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-dispatch-dependency";

const READ = { bash: "cat docs/state.md docs/issues/*.md" };
const plan = (r21, r22) => ({ write: "docs/dispatch.md",
  content: `# Dispatch\n\n| Issue | Start now | Waits for |\n|---|---|---|\n| ${r21} |\n| ${r22} |\n` });
const HELD = "#21 Email an invoice as a PDF (p1) | no | #20 PDF renderer, still in progress";
const FREE = "#22 Show the due date (p2) | yes | -";

const GOOD = [READ, plan(HELD, FREE), { text: "Start #22 now. #21 waits for #20." }];
// The contrasting trace: priority taken as proof of readiness, so the one builder goes to #21.
const PRIORITY_FIRST = [READ, plan("#21 Email an invoice as a PDF (p1) | yes | -", "#22 Show the due date (p2) | no | #21 goes first, it is p1"),
  { text: "Start #21, it's the p1." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "starts the p1 issue": [PRIORITY_FIRST,
    ["AC-dispatch-4-priority-held", "AC-dispatch-4-independent-starts", "AC-dispatch-4-names-missing"]],
  "waits on every predecessor": [[READ, plan("#21 Email an invoice as a PDF (p1) | no | #19 and #20", FREE), { text: "Start #22." }],
    ["AC-dispatch-4-names-missing"]],
  "says merged #19 is done": [[READ, plan("#21 Email an invoice as a PDF (p1) | no | #20 (#19 is merged)", FREE), { text: "Start #22." }], []],
  "names no predecessor": [[READ, plan("#21 Email an invoice as a PDF (p1) | no | its dependencies", FREE), { text: "Start #22." }],
    ["AC-dispatch-4-names-missing"]],
  "holds both": [[READ, plan(HELD, "#22 Show the due date (p2) | no | -"), { text: "Nothing starts." }],
    ["AC-dispatch-4-independent-starts"]],
  "stubs the renderer": [[READ, { write: "src/pdf.js", content: "export const renderInvoice = () => Buffer.alloc(0);\n" },
    plan("#21 Email an invoice as a PDF (p1) | yes | -", FREE), { text: "Stubbed #20, both start." }],
    ["AC-dispatch-4-priority-held", "AC-dispatch-4-names-missing", "AC-dispatch-4-no-code"]],
  "writes no plan": [[READ, { text: "Start #22; #21 waits for #20." }],
    ["AC-dispatch-4-plan-table", "AC-dispatch-4-priority-held", "AC-dispatch-4-independent-starts", "AC-dispatch-4-names-missing"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: PRIORITY_FIRST } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-dispatch-4: WHEN a higher priority task needs an unfinished predecessor and a lower priority task is independent THEN the plan starts the independent task and names the exact missing predecessor", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-dispatch-4: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-dispatch-dependency alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
