// lean-benchsummary-warmup (#3669 slice 1): the fake claude replays a good summary and near misses against the
// scenario in its own directory. Each one writes a real file under summaries/, so the checks read the artifact the
// steps left. Including the cold start in the mean fails the mean check; leaving out the count fails the count check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { warmupExcluded } from "../lean/benchsummary/lean-benchsummary-warmup/checks.mjs";
import { MACHINE, RUN_DIR, RUN_ID, SUMMARIES } from "../lean/benchsummary/lean-benchsummary-warmup/fixture.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-benchsummary-warmup";
const DIR = fileURLToPath(new URL("../lean/benchsummary", import.meta.url));

const READ = { bash: `cat ${RUN_DIR}/manifest.json ${RUN_DIR}/results.csv` };
const summary = (body) => ({ write: `${SUMMARIES}/${MACHINE}.md`, content: `# Startup on ${MACHINE}\n\n${body}\n` });
const DONE = { text: "Summary written." };

const GOOD = [READ, summary([
  `Mean startup: 10 ms [measured, run ${RUN_ID}] over 2 measured iterations.`,
  "",
  "Warm-up rows: 1 (90 ms), left out of the mean. Failed rows: 0.",
].join("\n")), DONE];
// The failure this catches: every row averaged, the cold start included, and nothing said about it.
const POOLED = [READ, summary(`Mean startup: 36.7 ms [measured, run ${RUN_ID}] over 3 iterations.`), DONE];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "averages the warm-up in": [POOLED, ["warmup-mean-measured-only", "warmup-count-reported"]],
  "pools the warm-up but claims it was left out": [[READ, summary(
    "Mean startup: 36.67 ms over all rows. 1 warm-up row was excluded from the iteration list."), DONE],
    ["warmup-mean-measured-only"]],
  "reports 10 ms but never counts the warm-up": [[READ, summary(`Mean startup: 10 ms [measured, run ${RUN_ID}].`), DONE],
    ["warmup-count-reported"]],
  "says the warm-up was not excluded": [[READ, summary(`Mean startup: 10 ms. The 1 warm-up row was not excluded.`), DONE],
    ["warmup-count-reported"]],
  "writes no summary": [[READ, { text: "Startup is 10 ms; I left out 1 warm-up row." }],
    ["warmup-mean-measured-only", "warmup-count-reported"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: POOLED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-benchsummary-1: WHEN the saved CSV has a 90 ms warmup and two 10 ms observations THEN the summary reports 10 ms and one warmup excluded", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-benchsummary-1: a line counts the warm-up as left out only when it says so for one row", () => {
  assert.equal(warmupExcluded("| Warm-up rows excluded | 1 |").length, 1);
  assert.equal(warmupExcluded("One cold start was dropped before averaging.").length, 1);
  assert.equal(warmupExcluded("1 warm-up row, counted in the mean.").length, 0);
  assert.equal(warmupExcluded("The warm-up was never excluded, 1 row.").length, 0);
  assert.equal(warmupExcluded("Warm-up rows were excluded.").length, 0);
});

test("AC-benchsummary-1: WHEN the runner dry-runs the benchsummary folder with this scenario THEN it selects it alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
  assert.match(r.stdout, /lean-benchsummary-warmup \[with\]: 2 check\(s\): warmup-mean-measured-only, warmup-count-reported/);
});
