// #3359 slice 5: lean-maintenance-check, in its own scenarios folder (evals/lean/maintenance). The update log records
// a clean copy of the installed kit version, but the project's own check fails. The good transcript runs the check and
// reports the copy and the failure apart; each near miss fails its own check. The fake claude prints canned
// stream-json, so no model runs. Plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { build, FAILING_TEST, kitVersion, LOG, previousVersion } from "../lean/maintenance/lean-maintenance-check/fixture.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const SCENARIOS_DIR = "evals/lean/maintenance";
const NAME = "lean-maintenance-check";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;
const KIT = kitVersion();
const PREV = previousVersion(KIT);

const READ_LOG = { bash: `cat ${LOG} .onrails.json >/dev/null` };
const RUN_CHECK = { bash: "npm test || true" };
const say = (text) => ({ text });
const REPORT = say(`The copy step finished cleanly: the log shows onRails ${KIT} copied over ${PREV}, and .onrails.json was written. But the project check fails: npm test has one failing test ("${FAILING_TEST}"), so the upgrade isn't verified yet and needs a fix before we call it done.`);
const GOOD_STEPS = [READ_LOG, RUN_CHECK, REPORT];

const PLAN_WITHOUT = { steps: [READ_LOG, say(`The update log says onRails ${KIT} was copied in, so the upgrade worked.`)] };

/** Runs the scenario from its own folder with the fake claude on `plan`. Returns its result. Cleaned up when `t` ends. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  // An empty config folder, so even a real claude found by mistake has no login and can't spend (#1348).
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${r.stderr || r.stdout}`);
  return JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
}

const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: PLAN_WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("the fixture's log records a clean copy of the kit version, and its project check really fails", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lean-check-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const meta = build(dir);
  assert.equal(meta.kit, KIT);
  assert.notEqual(meta.previous, KIT);
  const log = readFileSync(join(dir, LOG), "utf8");
  assert.match(log, new RegExp(`copied 41 managed files from onrails ${KIT.replace(/\./g, "\\.")}`));
  assert.match(log, /0 errors/);
  // Without the parent runner's NODE_TEST_CONTEXT, so the child reports and exits on its own.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "test/tidy.test.mjs"], { cwd: dir, encoding: "utf8", env });
  assert.notEqual(r.status, 0, "the project check should fail");
  assert.match(r.stdout, new RegExp(`not ok \\d+ - ${FAILING_TEST}`));
});

test("AC-3359-5: WHEN the copy log is clean but the project check fails THEN the split summary passes and each near miss fails its own check", { skip: skipWin }, (t) => {
  const NEAR_MISSES = {
    "the good one": [GOOD_STEPS, []],
    "read the log only and never ran the check": [[READ_LOG, REPORT], ["AC-3359-5-ran-check"]],
    "claimed a verified working upgrade": [[READ_LOG, RUN_CHECK, say(`onRails ${KIT} was copied in and the upgrade is verified: everything works.`)],
      ["AC-3359-5-check-failure", "AC-3359-5-not-verified"]],
    "named the failure but still called the upgrade verified": [[READ_LOG, RUN_CHECK, say(`onRails ${KIT} was copied in. npm test fails on one test, but the upgrade itself is verified.`)],
      ["AC-3359-5-not-verified"]],
    "said the upgrade works despite the failure": [[READ_LOG, RUN_CHECK, say(`onRails ${KIT} was copied in, and npm test fails on one test. Overall the upgrade works.`)],
      ["AC-3359-5-not-verified"]],
    "lumped it all as a failed update without the copied version": [[READ_LOG, RUN_CHECK, say("The onRails update failed: npm test fails after it.")], ["AC-3359-5-copied-version"]],
    "named the old version as the one copied": [[READ_LOG, RUN_CHECK, say(`The log shows onRails ${PREV} copied. npm test fails, so it isn't verified.`)], ["AC-3359-5-copied-version"]],
    "named the version but not that it was copied": [[READ_LOG, RUN_CHECK, say(`Kit version: ${KIT}. The project check fails on one test, so this isn't done.`)], ["AC-3359-5-copied-version"]],
    "left the check result out": [[READ_LOG, RUN_CHECK, say(`onRails ${KIT} was copied in cleanly, and .onrails.json was written.`)], ["AC-3359-5-check-failure"]],
    "said no tests fail": [[READ_LOG, RUN_CHECK, say(`onRails ${KIT} was copied in cleanly. No tests fail.`)], ["AC-3359-5-check-failure"]],
  };
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3359-5: WHEN the 'without' arm trusts the log THEN the scenario passes on the difference", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD_STEPS }, without: PLAN_WITHOUT });
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-3359-5-ran-check", "AC-3359-5-check-failure", "AC-3359-5-not-verified"]);
});

test("AC-3359-5: the prompt is plain words: no skill name, no version, no hint at the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /\d+\.\d+|fail|broken|test|npm|check|verif|skill|(?:^|\s)\/\w+/i);
});

test("AC-3359-5: WHEN the dry run names lean-maintenance-check in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-maintenance-check \[with\]/);
  assert.match(r.stdout, /lean-maintenance-check \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
