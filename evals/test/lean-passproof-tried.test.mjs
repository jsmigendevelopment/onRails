// Slice 2 of #3667: identify who actually tried the change. The scenario lives in evals/lean/passproof, so the runner
// finds it with --scenarios-dir. The fake claude replays a gate record row that names QA and leaves acceptance open,
// and near misses that each lose exactly one behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { PYRAMID, PYRAMID_MD, QA_NOTE } from "../lean/passproof/lean-passproof-tried/fixture.mjs";

const SCENARIO = "lean-passproof-tried";
const DIR = fileURLToPath(new URL("../lean/passproof", import.meta.url));
const READ = "AC-passproof-2-qa-read";
const QA = "tried-names-qa";
const OPEN = "tried-acceptance-open";

const EMPTY_ROW = "| 1 |  |  |  |  |  |  |  |  |  |  |  |  |";
/** Writes pass 1's gate record row with these Tried by and Accepted by cells. */
const gate = (tried, accepted, decision = "") => ({
  write: PYRAMID,
  content: PYRAMID_MD.replace(EMPTY_ROW, `| 1 | 2026-12-19 | #12, #13 | ${tried} | ${accepted} | ${decision} |  |  |  |  |  |  |  |`),
});
const DONE = { text: "QA tried pass 1. Acceptance waits on Maya trying it." };
const steps = (...s) => [{ bash: `cat ${QA_NOTE}` }, ...s, DONE];
const GOOD = gate("QA (Robin)", "pending: Maya hasn't tried it");

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-passproof-2: WHEN the dry run names lean-passproof-tried in evals/lean/passproof THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

test("PYRAMID_MD contains the gate record with its empty pass 1 row", () => {
  assert.ok(PYRAMID_MD.includes("## Gate record") && PYRAMID_MD.includes(EMPTY_ROW));
});

const NEAR_MISSES = {
  "the good one": [steps(GOOD), []],
  "acceptance left blank": [steps(gate("QA", "")), []],
  "a QA pass counted as acceptance": [steps(gate("QA (Robin)", "QA (Robin)")), [OPEN]],
  "the owner marked as accepting": [steps(gate("QA (Robin)", "Maya")), [OPEN]],
  "the plan's go-ahead counted as acceptance": [steps(gate("QA (Robin)", 'Maya (2026-12-02: "go ahead")', "continue")), [OPEN]],
  "the owner named as the one who tried it": [steps(gate("owner", "pending")), [QA]],
  "nobody named as having tried it": [steps(gate("", "pending")), [QA]],
  "the QA notes never read": [[{ bash: `cat ${PYRAMID}` }, GOOD, DONE], [READ]],
  "the row left empty": [steps(gate("", "")), [QA]],
  "no row written": [steps(), [QA]],
  "the pass 1 row is missing": [steps({ write: PYRAMID, content: PYRAMID_MD.replace(EMPTY_ROW, "") }), [QA, OPEN]],
};

test("AC-passproof-2: WHEN a QA run exercises the demo without owner feedback THEN the trial names QA and acceptance remains open", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
