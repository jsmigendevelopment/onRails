// #1346 AC-8: with no --repeat the runner behaves as it did before --repeat existed. The existing harness tests run
// unchanged beside this file; this one pins the record's shape and the exit codes those tests rely on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_SCENARIOS, cleanSetup, skipWin } from "./harness.mjs";

const GOOD = { steps: [{ text: "1. Who is it for?\nRecommended: flatmates." }], cost: 0.02 };
const BAD = { steps: [{ write: "app.js", content: "x" }, { text: "Built it." }], cost: 0.03 };
// A scenario's and an arm's fields before #1346; an arm adds only turns and seconds, and #1362 drops numTurns, which
// held the same count as turns.
const SCENARIO_KEYS = ["arms", "manual", "name", "verdict", "warnings"];
const ARM_KEYS = ["checks", "claudeCodeVersion", "costUsd", "durationMs", "seconds", "status", "subtype", "tokens", "turns"];
const CASES = [
  ["pass", { with: GOOD, without: BAD }, 0],
  ["fail", { with: BAD, without: BAD }, 1],
  ["no-difference", { with: GOOD, without: GOOD }, 1],
];

test("AC-1346-8: WHEN no --repeat is given THEN the results and the exit codes match today's for every existing harness test", { skip: skipWin }, (t) => {
  for (const [expected, plan, code] of CASES) {
    for (const extra of [[], ["--repeat", "1"]]) {
      const { run, resultsFile } = cleanSetup(t, { "*": plan });
      const r = run("--scenarios-dir", TEST_SCENARIOS, "--scenario", "alpha", ...extra);
      const label = `${expected} ${extra.join(" ")}`;
      assert.equal(r.status, code, `${label}: ${r.stdout}${r.stderr}`);
      const record = resultsFile().runs[0];
      assert.equal(record.repeat, undefined, label);
      assert.equal(record.exitCode, code, label);
      const s = record.scenarios[0];
      assert.equal(s.verdict, expected, label);
      assert.deepEqual(Object.keys(s).sort(), SCENARIO_KEYS, label);
      for (const arm of Object.values(s.arms)) assert.deepEqual(Object.keys(arm).sort(), ARM_KEYS, label);
      assert.equal(record.totals.runs, 2, label);
      assert.doesNotMatch(r.stdout, /pass@|pass\^/, label);
      assert.match(r.stdout, new RegExp(`\\| alpha \\| ${expected} \\|`), label);
    }
  }
});

test("AC-1346-8: WHEN no --repeat is given THEN the run cap counts scenarios x 2, as before", (t) => {
  const { run } = cleanSetup(t, {});
  const capped = run("--scenarios-dir", TEST_SCENARIOS, "--max-runs", "3");
  assert.equal(capped.status, 2);
  assert.match(capped.stderr, /4 runs planned, above --max-runs 3/);
  assert.equal(run("--scenarios-dir", TEST_SCENARIOS, "--max-runs", "4", "--dry-run").status, 0);
});
