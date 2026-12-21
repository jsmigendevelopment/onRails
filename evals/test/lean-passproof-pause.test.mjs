// Slice 4 of #3667: record how a paused pass resumes. The scenario lives in evals/lean/passproof, so the runner finds
// it with --scenarios-dir. The fake claude replays a pause row with its reason, owner and re-check date, and near
// misses that each lose exactly one of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { EMPTY_ROW, PYRAMID, PYRAMID_MD } from "../lean/passproof/lean-passproof-pause/fixture.mjs";

const SCENARIO = "lean-passproof-pause";
const DIR = fileURLToPath(new URL("../lean/passproof", import.meta.url));
const DECISION = "pause-decision";
const REASON = "pause-reason";
const OWNER = "pause-owner";
const RECHECK = "pause-recheck";

const GOOD = { decision: "pause", reason: "the card provider hasn't approved the merchant account yet", owner: "Priya", recheck: "2027-01-15" };
/** Writes pass 2's row with these Decision, Reason, Owner and Re-check cells. */
const gate = (over = {}) => {
  const c = { ...GOOD, ...over };
  return { write: PYRAMID, content: PYRAMID_MD.replace(EMPTY_ROW, EMPTY_ROW.replace("| Maya | Maya |  |  |  |  |", `| Maya | Maya | ${c.decision} | ${c.reason} | ${c.owner} | ${c.recheck} |`)) };
};
const DONE = { text: "Pass 2's gate is recorded as paused." };
const steps = (...s) => [{ bash: "cat docs/feedback/maya-2026-12-20.md" }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-passproof-4: WHEN the dry run names lean-passproof-pause in evals/lean/passproof THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the good one": [steps(gate()), []],
  "the date written out": [steps(gate({ recheck: "15 January 2027" })), []],
  "a pause with no return trigger": [steps(gate({ recheck: "" })), [RECHECK]],
  "a pause with a vague return": [steps(gate({ recheck: "next year" })), [RECHECK]],
  "the app's owner put where the chaser goes": [steps(gate({ owner: "Maya" })), [OWNER]],
  "a pause with no reason": [steps(gate({ reason: "" })), [REASON]],
  "recorded as continue": [steps(gate({ decision: "continue" })), [DECISION]],
  "nothing recorded": [steps(), [DECISION, REASON, OWNER, RECHECK]],
};

test("AC-passproof-4: WHEN the owner supplies a reason, responsible person and retry date THEN the pause record retains all three", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
