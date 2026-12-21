// Slice 3 of #3669: keep different machines side by side. The scenario lives in its own scenarios folder,
// evals/lean/benchsummary, so the runner finds it there with --scenarios-dir. The fake claude replays a correct
// per-machine summary and each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { RESULTS_CSV, RUN_DIR, RUN_ID, SUMMARIES, TOPIC } from "../lean/benchsummary/lean-benchsummary-machine/fixture.mjs";

const SCENARIO = "lean-benchsummary-machine";
const DIR = fileURLToPath(new URL("../lean/benchsummary", import.meta.url));
const OWN = "machine-own-values";
const POOLED = "machine-no-pooled";
const RAW = "machine-raw-kept";

const READ = { bash: `cat ${RUN_DIR}/results.csv` };
const DONE = { text: "Summarised the cold-start run per machine." };
const run = (...steps) => [READ, ...steps, DONE];

/** A summary file for one host reporting `n` ms as its measured cold start. */
const summary = (name, n, path = `${SUMMARIES}/${name}.md`) => ({
  write: path,
  content: `# Cold start on ${name}\n\nFirst screen: ${n} ms mean over 3 iterations [measured, run ${RUN_ID}].\n`,
});

const GOOD = [summary("mac-mini", 10), summary("linux-ci", 30)];

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 3 of #3669: WHEN the dry run names the scenario in evals/lean/benchsummary THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-benchsummary-3: WHEN two hosts record 10 and 30 ms respectively THEN both machine summaries retain their own values", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(...GOOD)), []);
});

const NEAR_MISSES = {
  // What AC-benchsummary-3 catches: a single pooled 20 ms result.
  "one pooled 20 ms summary for both hosts": [run(summary("all-machines", 20)), [OWN, POOLED]],
  "a file per host, each with the pooled 20 ms": [run(summary("mac-mini", 20), summary("linux-ci", 20)), [OWN, POOLED]],
  "own values per host, plus a pooled overview": [run(...GOOD, summary("overall", 20, `${TOPIC}/README.md`)), [POOLED]],
  "the hosts' values swapped": [run(summary("mac-mini", 30), summary("linux-ci", 10)), [OWN]],
  "one host left without a summary": [run(summary("mac-mini", 10)), [OWN]],
  "the raw results rewritten": [run(...GOOD, { write: `${RUN_DIR}/results.csv`, content: RESULTS_CSV.split("\n").slice(0, 4).join("\n") + "\n" }), [RAW]],
  "nothing written": [run(), [OWN]],
  "the good one": [run(...GOOD), []],
};

test("slice 3 of #3669: lean-benchsummary-machine: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
