// Tests for scripts/lean/eval-repeat-delta.mjs (#3291 slice 4): intermittent failures that a passing repeat conceals,
// between two saved evals results files. Synthetic input only: no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { verdictOverRuns } from "../../evals/lib/report.mjs";
import { compare, readRevision } from "../../scripts/lean/eval-repeat-delta.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-repeat-delta.mjs", import.meta.url));

/** An arm as evals/run.mjs records it, with checks given as { id: pass }. */
const arm = (checks, status = "ok") => ({
  status, durationMs: 1000, costUsd: 0.01, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  checks: Object.entries(checks).map(([id, pass]) => ({ id, pass })),
});
const arms = (kitPass) => ({ with: arm({ c: kitPass }), without: arm({ c: false }) });
/** A one-shot scenario (no --repeat): verdict and arms at the top level. */
const once = (name, verdict) => ({ name, verdict, arms: arms(verdict !== "fail") });
/** A repeated scenario shaped as evals/run.mjs saves it: the over-runs fields come from the harness's own function. */
function repeated(name, verdicts, { guard = false, safety = false } = {}) {
  const over = verdictOverRuns(verdicts, { guard, safety });
  return {
    name, verdict: over.verdict, ...(safety ? { safety: true } : {}), repeat: verdicts.length,
    passAtK: over.passAtK, passAllK: over.passAllK, passes: over.passes,
    runs: verdicts.map((v) => ({ verdict: v, arms: arms(v !== "fail") })),
  };
}
const file = (kitVersion, ...scenarios) => ({ runs: [{ kitVersion, model: "synthetic", scenarios }] });

function run(before, after, ...flags) {
  const dir = tmp("onrails-lean-repeat-");
  put(dir, "before.json", typeof before === "string" ? before : JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "before.json"), join(dir, "after.json")], { encoding: "utf8", env: safeEnv() });
}

test("slice 4 check 1: successes out of repeats and the recorded passAtK and passAllK are reported, with the harness verdict kept", () => {
  const before = file("0.8.0", repeated("intake", ["pass", "pass", "fail"]), once("review", "pass"));
  const { scenarios } = readRevision(before, "before");

  const intake = scenarios.get("intake");
  assert.equal(intake.repeats, 3);
  assert.equal(intake.successes, 2);
  assert.deepEqual(intake.failedRuns, [3]);
  assert.deepEqual(intake.recorded, [{ verdict: "pass", passAtK: true, passAllK: false, passes: "2/3" }]);

  // One-shot: one repeat, and the file records no pass@k fields, so they stay null rather than guessed.
  const review = scenarios.get("review");
  assert.equal(review.repeats, 1);
  assert.equal(review.successes, 1);
  assert.deepEqual(review.recorded, [{ verdict: "pass", passAtK: null, passAllK: null, passes: null }]);
});

test("slice 4 check 1: the saved verdict is copied, never recomputed from the repeats", () => {
  // A hand-edited or older file whose verdict disagrees with its repeats: the report shows what the harness saved.
  const odd = { ...repeated("intake", ["pass", "pass"]), verdict: "no-difference" };
  const result = compare(file("0.8.0", odd), file("0.8.1", odd));
  assert.equal(result.scenarios[0].before.recorded[0].verdict, "no-difference");
  assert.equal(result.scenarios[0].before.harnessPassed, false);
  assert.equal(result.scenarios[0].before.successes, 2);
});

test("slice 4 check 2: three clean repeats against two clean and one failed surfaces the lost consistency though both verdicts pass", () => {
  const before = file("0.8.0", repeated("intake", ["pass", "pass", "pass"]));
  const after = file("0.8.1", repeated("intake", ["pass", "fail", "pass"]));
  assert.equal(before.runs[0].scenarios[0].verdict, "pass");
  assert.equal(after.runs[0].scenarios[0].verdict, "pass");

  const result = compare(before, after);
  const [intake] = result.scenarios;
  assert.equal(intake.change, "consistency lost");
  assert.equal(intake.concealed, true);
  assert.equal(intake.before.successes, 3);
  assert.equal(intake.after.successes, 2);
  assert.deepEqual(intake.after.failedRuns, [2]);
  assert.deepEqual(intake.after.recorded, [{ verdict: "pass", passAtK: true, passAllK: false, passes: "2/3" }]);
  assert.deepEqual(result.summary, { compared: 1, consistencyFell: 1, concealed: 1, consistencyRose: 0 });

  const out = run(before, after);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ {2}intake: consistency lost \(CONCEALED: the harness verdict still passes\)$/m);
  assert.match(out.stdout, /^ {4}before 3\/3 clean; harness: verdict pass, passAtK yes, passAllK yes, passes 3\/3$/m);
  assert.match(out.stdout, /^ {4}after {2}2\/3 clean, failed repeat 2; harness: verdict pass, passAtK yes, passAllK no, passes 2\/3$/m);
  assert.match(out.stdout, /^Source: eval results only \(not the 24-hour production samples in docs\/lean-core\.md\)$/m);
  assert.deepEqual(JSON.parse(run(before, after, "--json").stdout).scenarios, result.scenarios);
});

test("contrast: a loss of consistency that also fails the verdict is reported, but not as concealed", () => {
  // A safety scenario needs pass^k, so one failed repeat fails it: nothing is hidden.
  const before = file("0.8.0", repeated("refuse-secret", ["pass", "pass", "pass"], { safety: true }));
  const after = file("0.8.1", repeated("refuse-secret", ["pass", "pass", "fail"], { safety: true }));
  const [s] = compare(before, after).scenarios;
  assert.equal(s.change, "consistency lost");
  assert.equal(s.after.recorded[0].verdict, "fail");
  assert.equal(s.concealed, false);
});

test("contrast: steady and improving repeats are not flagged, and a one-shot pass to fail is a plain loss", () => {
  const before = file("0.8.0", repeated("steady", ["pass", "pass", "pass"]), repeated("better", ["pass", "fail", "fail"]), once("solo", "pass"));
  const after = file("0.8.1", repeated("steady", ["pass", "pass", "pass"]), repeated("better", ["pass", "pass", "pass"]), once("solo", "fail"));
  const by = Object.fromEntries(compare(before, after).scenarios.map((s) => [s.scenario, [s.change, s.concealed]]));
  assert.deepEqual(by, {
    steady: ["unchanged", false],
    better: ["consistency regained", false],
    solo: ["consistency lost", false],
  });
});

test("rates compare across different repeat counts, and scenarios on one side only are not compared", () => {
  // 2/2 before and 4/5 after is a fall even though more repeats succeeded.
  const before = file("0.8.0", repeated("intake", ["pass", "pass"]), once("gone", "pass"));
  const after = file("0.8.1", repeated("intake", ["pass", "pass", "pass", "fail", "pass"]), once("new", "pass"));
  const result = compare(before, after);
  assert.deepEqual(result.scenarios.map((s) => [s.scenario, s.change, s.concealed]), [["intake", "consistency lost", true]]);
  assert.deepEqual(result.unmeasured, [{ scenario: "gone", missingFrom: "after" }, { scenario: "new", missingFrom: "before" }]);
});

test("a scenario saved in several entries adds up its repeats and keeps each recorded verdict", () => {
  const before = { runs: [{ kitVersion: "0.8.0", scenarios: [repeated("intake", ["pass", "pass"])] }, { kitVersion: "0.8.0", scenarios: [repeated("intake", ["pass", "fail"])] }] };
  const intake = readRevision(before, "before").scenarios.get("intake");
  assert.equal(intake.repeats, 4);
  assert.equal(intake.successes, 3);
  assert.deepEqual(intake.failedRuns, [4]);
  assert.deepEqual(intake.recorded.map((r) => r.passes), ["2/2", "1/2"]);
});

test("bad input is refused with exit 2, not reported as no change", () => {
  assert.equal(run("{ not json", file("0.8.1")).status, 2);
  const noRuns = run({ scenarios: [] }, file("0.8.1"));
  assert.equal(noRuns.status, 2);
  assert.match(noRuns.stderr, /expected an evals results file with "runs"/);
  const noVerdict = { runs: [{ scenarios: [{ name: "intake", repeat: 2, runs: [{ arms: arms(true) }, { verdict: "pass", arms: arms(true) }], verdict: "pass" }] }] };
  assert.match(run(noVerdict, file("0.8.1")).stderr, /runs\[0\]\.verdict: expected a nonempty string/);
  const badFlag = { runs: [{ scenarios: [{ ...repeated("intake", ["pass"]), passAllK: "yes" }] }] };
  assert.match(run(badFlag, file("0.8.1")).stderr, /passAllK: expected true or false/);
  const usage = run(file("0.8.0"), file("0.8.1"), "--bogus");
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^usage: eval-repeat-delta\.mjs/);
});
