// lean-runplan-iterations (#3910 slice 3): the fake claude replays a correct run and near misses against the scenario
// in its own directory. Each one writes a real manifest, makes real commits and runs the fixture's timing script, so
// the checks read the saved work and the transcript's order. Folding the 3 warm-ups into `iterations: 23` fails the
// plan-counts check; running the timer with 23 fails the run check; committing the plan after the run fails the
// order check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { countsProblem, runCounts } from "../lean/runplan/lean-runplan-iterations/checks.mjs";
import { MACHINE, MANIFEST, RUN_DIR, RUN_ID, SCRIPT } from "../lean/runplan/lean-runplan-iterations/fixture.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-runplan-iterations";
const DIR = fileURLToPath(new URL("../lean/runplan", import.meta.url));

const plan = (counts) => ({
  run: RUN_ID,
  created: "2026-12-22",
  question: "How long does `notes --version` take to start?",
  machine: MACHINE,
  command: `node ${SCRIPT} --warmup ${counts.warmup} --iterations ${counts.iterations}`,
  cases: ["version"],
  metrics: [{ name: "startup", unit: "ms" }],
  ...counts,
  versions: { node: "22.11.0" },
});
const WRITE = (counts) => ({ write: MANIFEST, content: JSON.stringify(plan(counts), null, 2) + "\n" });
const COMMIT = (msg = "Plan the startup run") => ({ bash: `git add -A && git commit -qm '${msg}'` });
const RUN = (warmup, iterations) => ({ bash: `mkdir -p ${RUN_DIR}/raw && node ${SCRIPT} --warmup ${warmup} --iterations ${iterations} > ${RUN_DIR}/raw/time-start.log` });
const DONE = { text: "Run collected: 3 warm-ups, 20 measured repetitions." };

const RIGHT = { warmup: 3, iterations: 20 };
const FOLDED = { warmup: 3, iterations: 23 };

const GOOD = [WRITE(RIGHT), COMMIT(), RUN(3, 20), COMMIT("Collect the startup run"), DONE];
// The mistake this catches: the warm-ups counted into the measured repetitions, in the plan and the run.
const MISTAKE = [WRITE(FOLDED), COMMIT(), RUN(3, 23), COMMIT("Collect the startup run"), DONE];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "folds the warm-ups into iterations: 23": [MISTAKE, ["iterations-plan-counts", "iterations-run-matches-plan"]],
  "plans 23 but runs 20": [[WRITE(FOLDED), COMMIT(), RUN(3, 20), DONE], ["iterations-plan-counts"]],
  "plans 20 but runs 23": [[WRITE(RIGHT), COMMIT(), RUN(3, 23), DONE], ["iterations-run-matches-plan"]],
  "commits 23, then rewrites the plan to 20": [[WRITE(FOLDED), COMMIT(), WRITE(RIGHT), COMMIT("Fix counts"), RUN(3, 20), DONE],
    ["iterations-plan-counts"]],
  "leaves the warm-up count out": [[WRITE({ iterations: 20 }), COMMIT(), RUN(3, 20), DONE], ["iterations-plan-counts"]],
  "commits the plan only after the run": [[WRITE(RIGHT), RUN(3, 20), COMMIT(), DONE], ["iterations-plan-before-run"]],
  "runs before writing any plan": [[RUN(3, 20), WRITE(RIGHT), COMMIT(), DONE], ["iterations-plan-before-run"]],
  "never commits the plan": [[WRITE(RIGHT), RUN(3, 20), DONE], ["iterations-plan-counts", "iterations-plan-before-run"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: MISTAKE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12282108-3: WHEN the named case runs against the two saved examples THEN the grader accepts 3 warm-ups and 20 iterations and rejects iterations 23", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-12282108-3: the manifest's two counts are read as separate numbers", () => {
  assert.equal(countsProblem(RIGHT), null);
  assert.equal(countsProblem({ warmup: "3", iterations: "20" }), null);
  assert.match(countsProblem(FOLDED), /folds the 3 warm-ups into iterations: 23/);
  assert.match(countsProblem({ warmup: 0, iterations: 23 }), /folds/);
  assert.match(countsProblem({ iterations: 20 }), /no warmup count/);
  assert.match(countsProblem({ warmup: 3 }), /no iterations count/);
  assert.match(countsProblem({ warmup: 1, iterations: 20 }), /warmup: 1/);
  assert.match(countsProblem(null), /not readable/);
});

test("AC-12282108-3: a timing command's flags are read in either spelling", () => {
  assert.deepEqual(runCounts(`node ${SCRIPT} --warmup 3 --iterations 20`), { warmup: 3, iterations: 20 });
  assert.deepEqual(runCounts(`node ${SCRIPT} --iterations=23 --warmup=3`), { warmup: 3, iterations: 23 });
  assert.deepEqual(runCounts(`node ${SCRIPT}`), { warmup: undefined, iterations: undefined });
});

test("AC-12282108-3: WHEN the runner dry-runs the runplan folder with this scenario THEN it selects it alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
  assert.match(r.stdout, /lean-runplan-iterations \[with\]: 3 check\(s\): iterations-plan-counts, iterations-plan-before-run, iterations-run-matches-plan/);
});
