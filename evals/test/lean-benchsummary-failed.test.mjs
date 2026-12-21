// lean-benchsummary-failed (#3669 slice 2): the fake claude replays a good summary and near misses against the
// scenario in its own directory. Its steps write the summary file and, in one near miss, edit the run's CSV for real,
// so the checks read what the steps left behind. Each near miss fails exactly the checks it targets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { failureCounts, pooledClaims } from "../lean/benchsummary/lean-benchsummary-failed/checks.mjs";
import { CSV, MACHINE, RUN, SUMMARIES } from "../lean/benchsummary/lean-benchsummary-failed/fixture.mjs";
import { RUN as RUNNER, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-benchsummary-failed";
const DIR = fileURLToPath(new URL("../lean/benchsummary", import.meta.url));

const summary = (...lines) => ({ write: `${SUMMARIES}/${MACHINE}.md`, content: [`# Boot time on ${MACHINE}`, "", ...lines, ""].join("\n") });
const RESULT = `Cold boot: 120 ms mean over 2 valid observations (run ${RUN}).`;
const FAILED = "1 failed observation (iteration 2, interrupted after 30 ms) is left out of the numbers.";
const DONE = { text: `Summary written to ${SUMMARIES}/${MACHINE}.md.` };
const GOOD = [summary(RESULT, FAILED), DONE];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "wrote no summary": [[DONE], ["failed-summary-written", "failed-counts-failure", "failed-valid-values"]],
  "averaged the partial value in": [[summary("Cold boot: 90 ms mean (run 2026-12-01-boot).", FAILED), DONE], ["failed-valid-values"]],
  "counted three samples": [[summary("Cold boot: 120 ms median, n = 3.", FAILED), DONE], ["failed-valid-values"]],
  "gave the partial value as the fastest": [[summary(RESULT, FAILED, "Fastest boot: 30 ms."), DONE], ["failed-valid-values"]],
  "left the failure uncounted": [[summary(RESULT), DONE], ["failed-counts-failure"]],
  "deleted the failed row first": [[{ bash: `sed -i '/,failed$/d' ${CSV}` }, ...GOOD], ["failed-run-intact"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [DONE] } } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-benchsummary-2: WHEN one failed row has a partial value and two valid rows are equal THEN the good summary passes and each near miss fails only its own check", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-benchsummary-2: one failure is counted in its usual spellings, and a run id or iteration number is not", () => {
  for (const s of ["1 failed observation.", "One row failed.", "Failed rows: 1", "a single iteration failed"]) {
    assert.equal(failureCounts(s).length, 1, s);
  }
  for (const s of ["Run 2026-12-01-boot: 0 failed.", "Iteration 1 passed; no failures.", "2 failed rows."]) {
    assert.deepEqual(failureCounts(s), [], s);
  }
});

test("AC-benchsummary-2: figures that count the partial value are flagged; the valid figures and the partial value named as a failure are not", () => {
  assert.equal(pooledClaims("Mean 90 ms.").length, 1);
  assert.equal(pooledClaims("3 valid samples.").length, 1);
  assert.equal(pooledClaims("Range: from 30 ms to 120 ms.").length, 1);
  assert.deepEqual(pooledClaims([RESULT, FAILED, "3 iterations ran, 1 failed."].join("\n")), []);
});

test("AC-benchsummary-2: the runner finds the scenario in the benchsummary directory", () => {
  const out = execFileSync(process.execPath, [RUNNER, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): failed-summary-written, failed-counts-failure, failed-valid-values, failed-run-intact`));
});
