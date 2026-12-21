// Slice 5 of #3667: follow one finding across consecutive passes. The scenario lives in evals/lean/passproof, so the
// runner finds it with --scenarios-dir. The fake claude replays a Debt table that links D2 to #14, and near misses that
// each lose exactly one behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { D1, D2, D3, PYRAMID, PYRAMID_MD } from "../lean/passproof/lean-passproof-debt/fixture.mjs";

const SCENARIO = "lean-passproof-debt";
const DIR = fileURLToPath(new URL("../lean/passproof", import.meta.url));
const ONE = "debt-one-id";
const PICKED = "debt-picked";
const STABLE = "debt-ids-stable";

const D2_PICKED = D2.replace("| pass 1 |  |", "| pass 1 | picked (#14) |");
/** Writes the Debt table with these rows in place of the original three. */
const table = (...rows) => ({ write: PYRAMID, content: PYRAMID_MD.replace(`${D2}\n${D1}\n${D3}\n`, rows.join("\n") + "\n") });
const DONE = { text: "The Debt table is up to date." };
const steps = (...s) => [{ bash: "cat docs/issues/14.md" }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-passproof-5: WHEN the dry run names lean-passproof-debt in evals/lean/passproof THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the good one": [steps(table(D2_PICKED, D1, D3)), []],
  "a second finding created for the same work": [steps(table(D2, D1, D3, "| D4 | Search should match accents (#14) | required | pass 2 | picked (#14) |")), [ONE, PICKED]],
  "the finding renumbered when picked": [steps(table(D1, D3, D2_PICKED.replace("| D2 |", "| D4 |"))), [ONE, PICKED]],
  "picked and deferred at once": [steps(table(D2.replace("| pass 1 |  |", "| pass 1 | picked (#14), deferred |"), D1, D3)), [PICKED]],
  "picked with no ticket named": [steps(table(D2.replace("| pass 1 |  |", "| pass 1 | picked |"), D1, D3)), [PICKED]],
  "the others renumbered": [steps(table(D2_PICKED, D1.replace("| D1 |", "| D3 |"), D3.replace("| D3 |", "| D1 |"))), [STABLE]],
  "left open": [steps(), [PICKED]],
};

test("AC-passproof-5: WHEN an open finding is picked up by a named ticket in the next pass THEN one stable ID links the pickup and ticket", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
