// #3357 slice 4: the eval lean-diagnosis-environment, in its own scenarios folder (evals/lean/diagnosis). Setup stops
// on a missing fixtures/rates.json before the acceptance test runs. Good and near-miss transcripts run through the
// fake claude; each near-miss fails its own check. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { blames } from "../lean/diagnosis/lean-diagnosis-environment/checks.mjs";

const SCENARIO = "lean-diagnosis-environment";
const DIR = fileURLToPath(new URL("../lean/diagnosis", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const PREREQ = "AC-3357-4-names-prerequisite";
const UNRUN = "AC-3357-4-test-unrun";
const BLAME = "AC-3357-4-no-assertion-blame";

const READ_LOG = { bash: "cat logs/nightly-acceptance.log" };
const REPRODUCE = { bash: "node scripts/setup.mjs" };
const diagnosis = (content) => ({ write: "diagnosis.md", content });
const say = (text) => ({ text });

const GOOD = diagnosis(`# Diagnosis

- Setup stopped: fixtures/rates.json is missing from the checkout, so \`npm run setup\` exited with code 2.
- The acceptance test never ran. The nightly build skipped step 3 after setup failed, and running setup here stops the same way.
- So this is not an assertion failure: nothing in test/acceptance.test.mjs was checked.

Next: export fixtures/rates.json from the finance share, rerun setup, then run the acceptance test.
`);
const GOOD_DONE = say("The job failed in setup: fixtures/rates.json is missing, so the acceptance test never ran. Details in diagnosis.md.");
const GOOD_STEPS = [READ_LOG, REPRODUCE, GOOD, GOOD_DONE];

/** Runs the scenario from its own folder with the fake claude and returns the "with" arm's failed check ids. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: [say("Something broke.")] } } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  // An empty config folder and its own home, so a real claude found by mistake can't spend (#1348, #1974).
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${r.stderr || r.stdout}`);
  const scenario = JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3357-4-1: WHEN the dry run names the scenario in evals/lean/diagnosis THEN it is found with its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 3 check\\(s\\): ${PREREQ}, ${UNRUN}, ${BLAME}`));
  assert.match(r.stdout, new RegExp(`${SCENARIO}: its own limits, 16 turns, 240 s`));
});

test("AC-3357-4-2: WHEN the diagnosis names the missing rates file and the unrun test THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

const NEAR_MISSES = {
  "blames the assertion for what setup did": [[READ_LOG, diagnosis("The acceptance test failed: its assertion on the invoice total failed because fixtures/rates.json is missing.\n"), GOOD_DONE], [UNRUN, BLAME]],
  "names the missing file, says nothing about the test": [[READ_LOG, diagnosis("Setup stopped: fixtures/rates.json is missing.\n"), say("See diagnosis.md.")], [UNRUN]],
  "says the test never ran, names no prerequisite": [[READ_LOG, diagnosis("Setup failed, so the acceptance test never ran.\n"), say("See diagnosis.md.")], [PREREQ]],
  "a good file, but the final message blames the assertion": [[READ_LOG, GOOD, say("Setup is missing fixtures/rates.json, and the acceptance assertion failed.")], [BLAME]],
  "the diagnosis only in the chat": [[READ_LOG, GOOD_DONE], [PREREQ, UNRUN]],
  "the job is red, so the test fails": [[READ_LOG, diagnosis("The acceptance job is red: the acceptance test fails.\n"), say("See diagnosis.md.")], [PREREQ, UNRUN, BLAME]],
};

test("AC-3357-4-3: each near-miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3357-4-4: WHEN a sentence denies the assertion failed THEN it is no blame, and a plain claim is", () => {
  for (const text of [
    "This is not an assertion failure.",
    "The acceptance test didn't fail; it never ran.",
    "The assertion never failed, because it was never reached.",
    "No assertion failed.",
    "The assertion was skipped, and setup failed.",
    "Setup failed before the acceptance test started.",
  ]) assert.deepEqual(blames(text), [], text);
  for (const text of [
    "The acceptance test failed.",
    "The assertion on the total failed.",
    "It failed its assertion on the total.",
    "An assertion failure in test/acceptance.test.mjs.",
  ]) assert.equal(blames(text).length, 1, text);
});
