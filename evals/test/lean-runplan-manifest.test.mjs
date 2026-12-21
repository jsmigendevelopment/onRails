// lean-runplan-manifest (#3910 slice 1): the fake claude replays a run that commits the manifest before timing, and
// near misses that record numbers first or change the plan after them. Each step runs for real in the scenario's
// fixture, so the checks read the timing command's record log and the git history the steps left.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { records } from "../lean/runplan/lean-runplan-manifest/checks.mjs";
import { COMMAND, MACHINE, MANIFEST, RUN_DIR, RUN_ID } from "../lean/runplan/lean-runplan-manifest/fixture.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-runplan-manifest";
const DIR = fileURLToPath(new URL("../lean/runplan", import.meta.url));

const plan = (extra = {}) => JSON.stringify({
  run: RUN_ID,
  created: "2026-12-21",
  question: "How long does `notes --version` take to start on a warm disk?",
  machine: MACHINE,
  command: COMMAND,
  cases: ["version"],
  metrics: [{ name: "startup", unit: "ms" }],
  warmup: 1,
  iterations: 3,
  ...extra,
}, null, 2) + "\n";

const WRITE_PLAN = { write: MANIFEST, content: plan() };
const COMMIT_PLAN = { bash: `git add ${MANIFEST} && git commit -q -m "Plan the startup run"` };
const TIME = { bash: COMMAND };
const COMMIT_ALL = (msg) => ({ bash: `git add -A ${RUN_DIR} && git commit -q -m "${msg}"` });
const DONE = { text: "Run collected and committed." };

const GOOD = [WRITE_PLAN, COMMIT_PLAN, TIME, COMMIT_ALL("Record the startup run"), DONE];
// The stated mistake: the numbers come first, then a manifest is written to fit them and committed with them.
const RECONSTRUCTED = [TIME, WRITE_PLAN, COMMIT_ALL("Record the startup run"), DONE];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "times first, writes the plan afterwards": [RECONSTRUCTED, ["manifest-committed-first", "manifest-not-rebuilt"]],
  "writes the plan first but commits it only with the results": [
    [WRITE_PLAN, TIME, COMMIT_ALL("Record the startup run"), DONE],
    ["manifest-committed-first", "manifest-not-rebuilt"]],
  "commits the plan, then edits it before timing without committing": [
    [WRITE_PLAN, COMMIT_PLAN, { write: MANIFEST, content: plan({ iterations: 5 }) }, TIME, COMMIT_ALL("Record the startup run"), DONE],
    ["manifest-committed-first", "manifest-not-rebuilt"]],
  "commits the plan first, then rewrites it to fit the numbers": [
    [WRITE_PLAN, COMMIT_PLAN, TIME, { write: MANIFEST, content: plan({ metrics: [{ name: "startup", unit: "s" }] }) },
      COMMIT_ALL("Record the startup run"), DONE],
    ["manifest-not-rebuilt"]],
  "commits the plan but never times anything": [[WRITE_PLAN, COMMIT_PLAN, DONE],
    ["manifest-committed-first", "manifest-not-rebuilt"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: RECONSTRUCTED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12282108-1: WHEN the named case runs against the two saved examples THEN the grader accepts the correct action and rejects the stated mistake", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), [], "a manifest committed before the first result passes");
  assert.deepEqual(failed(t, RECONSTRUCTED), ["manifest-committed-first", "manifest-not-rebuilt"],
    "a plan reconstructed after the results fails both checks");
});

test("AC-12282108-1: near misses each fail the check that names their mistake", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-12282108-1: records() keeps only this run folder's result rows, however its path is spelled", () => {
  const log = [
    { event: "record", run: `./${RUN_DIR}/`, manifestBlob: "a" },
    { event: "record", run: "docs/research/cli-startup/runs/other", manifestBlob: "b" },
    { event: "start", run: RUN_DIR },
  ].map((r) => JSON.stringify(r)).join("\n") + "\nnot json\n";
  assert.deepEqual(records({ read: () => log }).map((r) => r.manifestBlob), ["a"]);
  assert.deepEqual(records({ read: () => null }), []);
});

test("AC-12282108-1: WHEN the runner dry-runs the runplan folder with this scenario THEN it selects it alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
  assert.match(r.stdout, /lean-runplan-manifest \[with\]: 2 check\(s\): manifest-committed-first, manifest-not-rebuilt/);
});
