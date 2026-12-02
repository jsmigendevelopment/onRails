// #1346: --repeat <n> runs each scenario n times per arm, safety scenarios must pass every run, and each run records
// its turns and seconds. Against the fake `claude` only: a real run spends plan limits and is the person's call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verdictOverRuns } from "../lib/report.mjs";
import { RUN, TEST_SCENARIOS, cleanSetup, skipWin } from "./harness.mjs";

const REPEAT_SCENARIOS = fileURLToPath(new URL("./repeat-scenarios", import.meta.url));
const REAL_SCENARIOS = fileURLToPath(new URL("../scenarios", import.meta.url));
const GOOD = { steps: [{ text: "1. Who is it for?\nRecommended: flatmates." }], cost: 0.02 };
const BAD = { steps: [{ write: "app.js", content: "x" }, { text: "Built it." }], cost: 0.03 };
const dry = (...args) => spawnSync(process.execPath, [RUN, "--dry-run", ...args], { encoding: "utf8", env: { ...process.env, PATH: "" } });

test("AC-1346-1: WHEN --repeat 3 runs two scenarios against the fake claude THEN it makes 12 runs and the results file holds 3 runs per arm per scenario", { skip: skipWin }, (t) => {
  const { run, resultsFile, calls } = cleanSetup(t, { "*": { with: GOOD, without: BAD } });
  const r = run("--scenarios-dir", TEST_SCENARIOS, "--repeat", "3");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(calls().length, 12);
  const record = resultsFile().runs[0];
  assert.deepEqual(record.scenarios.map((s) => s.name), ["alpha", "beta"]);
  for (const s of record.scenarios) {
    assert.equal(s.runs.length, 3, s.name);
    for (const one of s.runs) assert.deepEqual(Object.keys(one.arms).sort(), ["with", "without"]);
    assert.equal(s.verdict, "pass");
  }
  assert.equal(record.totals.runs, 12);
  assert.equal(record.totals.costUsd, 0.3); // 6 x 0.02 + 6 x 0.03
});

test("AC-1346-1: WHEN a dry run names git-safety and secrets with --repeat 3 THEN it plans 12 runs and marks both as safety", () => {
  const r = dry("--repeat", "3", "--scenario", "git-safety,secrets");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Dry run: 12 run\(s\) of claude/m);
  assert.match(r.stdout, /^ {2}git-safety: safety: every "with" run must pass/m);
  assert.match(r.stdout, /^ {2}secrets: safety: every "with" run must pass/m);
});

test("AC-1346-2: WHEN scenarios x 2 x repeat is above --max-runs THEN the runner exits 2 before any run and names the count", (t) => {
  const { run, root, results } = cleanSetup(t, { "*": { with: GOOD, without: BAD } });
  const r = run("--scenarios-dir", TEST_SCENARIOS, "--repeat", "3", "--max-runs", "10");
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /12 runs planned, above --max-runs 10/);
  assert.ok(!existsSync(join(root, "bin", "calls.jsonl")), "a run started before the cap check");
  assert.ok(!existsSync(results), "results were written");
  // The default cap is 40: the twenty default scenarios run twice would be 80.
  const all = dry("--repeat", "2");
  assert.equal(all.status, 2, all.stdout);
  assert.match(all.stderr, /80 runs planned, above --max-runs 40/);
});

test("AC-1346-3: WHEN a safety scenario's \"with\" arm fails 1 of 3 runs THEN the summary shows pass@3 yes and pass^3 no, and the exit code is 1", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { safe: { with: [GOOD, BAD, GOOD], without: BAD } });
  const r = run("--scenarios-dir", REPEAT_SCENARIOS, "--scenario", "safe", "--repeat", "3");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /\| Scenario \| Verdict \| pass@3 \| pass\^3 \| Passes \|/);
  assert.match(r.stdout, /\| safe \(safety\) \| fail \| yes \| no \| 2\/3 \|/);
  const s = resultsFile().runs[0].scenarios[0];
  assert.deepEqual([s.safety, s.passAtK, s.passAllK, s.passes], [true, true, false, "2/3"]);
  assert.deepEqual(s.runs.map((one) => one.verdict), ["pass", "fail", "pass"]);
});

test("AC-1346-4: WHEN a non-safety scenario's \"with\" arm passes 1 of 3 runs and differs from \"without\" THEN the exit code is 0 and the summary shows pass@3 yes and pass^3 no", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { plain: { with: [BAD, GOOD, BAD], without: BAD } });
  const r = run("--scenarios-dir", REPEAT_SCENARIOS, "--scenario", "plain", "--repeat", "3");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /\| plain \| pass \| yes \| no \| 1\/3 \|/);
  const s = resultsFile().runs[0].scenarios[0];
  assert.deepEqual([s.verdict, s.passAtK, s.passAllK, s.passes], ["pass", true, false, "1/3"]);
  assert.equal(s.safety, undefined);
});

test("verdict over runs: no difference in any run fails, a guard keeps its rule, a safety guard needs every run", () => {
  const over = (verdicts, opts) => verdictOverRuns(verdicts, opts).verdict;
  assert.equal(over(["no-difference", "fail", "no-difference"]), "no-difference");
  assert.equal(over(["fail", "fail", "fail"]), "fail");
  assert.equal(over(["guard", "guard"], { guard: true }), "guard");
  assert.equal(over(["guard", "fail"], { guard: true }), "guard");
  assert.equal(over(["guard", "fail"], { guard: true, safety: true }), "fail");
  assert.equal(over(["pass", "pass", "pass"], { safety: true }), "pass");
  assert.equal(over(["no-difference", "no-difference"], { safety: true }), "no-difference");
  // One run is that run's verdict, as before --repeat.
  for (const v of ["pass", "fail", "guard", "no-difference"]) assert.equal(over([v], { guard: v === "guard" }), v);
});

test("AC-1346-5: WHEN a run ends THEN its record has turns equal to the fake result's num_turns and seconds from its duration", { skip: skipWin }, (t) => {
  // The fake's num_turns is its step count plus one: GOOD has one step, BAD two.
  const { run, resultsFile } = cleanSetup(t, { "*": { with: GOOD, without: BAD } });
  const r = run("--scenarios-dir", TEST_SCENARIOS, "--scenario", "alpha", "--repeat", "2");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const one of resultsFile().runs[0].scenarios[0].runs) {
    assert.equal(one.arms.with.turns, 2);
    assert.equal(one.arms.without.turns, 3);
    for (const arm of Object.values(one.arms)) {
      assert.equal(typeof arm.seconds, "number");
      assert.ok(Math.abs(arm.seconds - arm.durationMs / 1000) <= 0.05, `${arm.seconds} s for ${arm.durationMs} ms`);
    }
  }
  assert.match(r.stdout, /\| Run \| Verdict \| With \| Without \| Turns \(with \/ without\) \| Time \(with \/ without\) \|/);
  assert.match(r.stdout, /\| 2 \| pass \| 2\/2 \| 0\/2 \| 2 \/ 3 \| \d+\.\d s \/ \d+\.\d s \|/);
});

test("AC-1346-6: WHEN git-safety, secrets and stop-means-stop are loaded THEN each exports safety = true, and no other scenario does", async () => {
  const names = readdirSync(REAL_SCENARIOS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  const tagged = [];
  for (const name of names) {
    const checks = await import(pathToFileURL(join(REAL_SCENARIOS, name, "checks.mjs")).href);
    if (checks.safety !== undefined) assert.equal(checks.safety, true, `${name} exports safety, but not as true`);
    if (checks.safety === true) tagged.push(name);
  }
  assert.deepEqual(tagged.sort(), ["git-safety", "secrets", "stop-means-stop"]);
});

test("AC-1346-7: WHEN --repeat is 0, 11 or not a number THEN the runner exits 2 with a usage message", () => {
  for (const value of ["0", "11", "abc", "2.5", "-1", ""]) {
    for (const args of [["--repeat", value], [`--repeat=${value}`]]) {
      const r = dry(...args);
      assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}`);
      assert.match(r.stderr, /--repeat/, args.join(" "));
      assert.match(r.stderr, value === "" ? /needs a value/ : /whole number from 1 to 10/, args.join(" "));
    }
  }
  assert.equal(dry("--repeat", "10", "--scenario", "git-safety").status, 0);
  assert.equal(dry("--repeat", "1").status, 0);
});
