// Tests for scripts/lean/eval-check-delta.mjs (#3291 slice 1): which with-kit checks regressed between two saved evals
// results files, matched by scenario name and check ID. Synthetic input only: no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compare, format, readRevision } from "../../scripts/lean/eval-check-delta.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-check-delta.mjs", import.meta.url));

/** An arm as evals/run.mjs records it, with checks given as { id: pass }. */
const arm = (checks, status = "ok") => ({
  status, durationMs: 1000, costUsd: 0.01, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  checks: Object.entries(checks).map(([id, pass]) => ({ id, pass })),
});
/** The control arm is irrelevant here, so every scenario gets the same one. */
const arms = (withChecks) => ({ with: arm(withChecks), without: arm({ other: false }) });
/** A one-shot scenario (no --repeat): arms at the top level. */
const once = (name, withChecks) => ({ name, verdict: "pass", arms: arms(withChecks) });
/** A repeated scenario: one record per repeat. */
const repeated = (name, ...runs) => ({ name, verdict: "pass", repeat: runs.length, runs: runs.map((c) => ({ verdict: "pass", arms: arms(c) })) });
const file = (kitVersion, ...scenarios) => ({ runs: [{ kitVersion, model: "synthetic", scenarios }] });

const counts = (result) => Object.fromEntries(result.checks.map((c) => [`${c.scenario}:${c.check}`, `${c.before.passes}/${c.before.runs} → ${c.after.passes}/${c.after.runs} ${c.change}`]));

function run(before, after, ...flags) {
  const dir = tmp("onrails-lean-check-");
  put(dir, "before.json", typeof before === "string" ? before : JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "before.json"), join(dir, "after.json")], { encoding: "utf8", env: safeEnv() });
}

test("slice 1 check 1: scenarios match by name and checks by ID on the with-kit arm, with before and after pass counts per common check", () => {
  // Scenarios and checks in a different order on each side still match. The control arm never counts.
  const before = file("0.8.0", once("intake", { "asks-first": true, "names-file": false }), once("review", { "cites-line": true }));
  const after = file("0.8.1", once("review", { "cites-line": true }), once("intake", { "names-file": true, "asks-first": true }));
  const result = compare(before, after);
  assert.equal(result.arm, "with");
  assert.deepEqual(counts(result), {
    "intake:asks-first": "1/1 → 1/1 unchanged",
    "intake:names-file": "0/1 → 1/1 improved",
    "review:cites-line": "1/1 → 1/1 unchanged",
  });
  assert.equal(result.checks.some((c) => c.check === "other"), false);
  assert.deepEqual(result.before.kitVersions, ["0.8.0"]);
  assert.deepEqual(result.after.kitVersions, ["0.8.1"]);

  const out = run(before, after);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ {2}intake › names-file: 0\/1 → 1\/1 \(improved\)$/m);
  assert.match(out.stdout, /^Source: eval results only \(not the 24-hour production samples in docs\/lean-core\.md\)$/m);
});

test("slice 1 check 1: repeated runs add up per check, one-shot runs count once", () => {
  const before = file("0.8.0", repeated("intake", { c: true }, { c: true }, { c: true }), once("review", { d: true }));
  const after = file("0.8.1", repeated("intake", { c: true }, { c: false }, { c: true }), once("review", { d: true }));
  const { checks } = readRevision(before, "before");
  assert.deepEqual([...checks.values()].map(({ check, passes, runs }) => [check, passes, runs]), [["c", 3, 3], ["d", 1, 1]]);
  assert.deepEqual(counts(compare(before, after)), { "intake:c": "3/3 → 2/3 regressed", "review:d": "1/1 → 1/1 unchanged" });
});

test("slice 1 check 2: one pass and one failure swapped with the total unchanged names the regression and the improvement apart", () => {
  const before = file("0.8.0", once("intake", { "asks-first": true, "no-guess": false, "names-file": true }));
  const after = file("0.8.1", once("intake", { "asks-first": false, "no-guess": true, "names-file": true }));
  const result = compare(before, after);
  assert.deepEqual(result.summary.totalBefore, { passes: 2, runs: 3 });
  assert.deepEqual(result.summary.totalAfter, { passes: 2, runs: 3 });
  assert.equal(result.summary.totalHidesRegression, true);
  assert.deepEqual(result.regressions, [{ scenario: "intake", check: "asks-first", before: { passes: 1, runs: 1 }, after: { passes: 0, runs: 1 } }]);
  assert.deepEqual(result.improvements, [{ scenario: "intake", check: "no-guess", before: { passes: 0, runs: 1 }, after: { passes: 1, runs: 1 } }]);

  const out = run(before, after);
  assert.equal(out.status, 0, out.stderr);
  const text = out.stdout;
  assert.match(text, /^Total passes over common checks: before 2\/3, after 2\/3$/m);
  assert.match(text, /^The total is unchanged, but the checks below regressed: the total hides them\.$/m);
  const regressed = text.slice(text.indexOf("Regressed:"), text.indexOf("Improved:"));
  const improved = text.slice(text.indexOf("Improved:"), text.indexOf("Every common check"));
  assert.match(regressed, /^ {2}intake › asks-first: 1\/1 → 0\/1$/m);
  assert.doesNotMatch(regressed, /no-guess/);
  assert.match(improved, /^ {2}intake › no-guess: 0\/1 → 1\/1$/m);
  assert.doesNotMatch(improved, /asks-first/);

  const json = JSON.parse(run(before, after, "--json").stdout);
  assert.deepEqual(json.regressions, result.regressions);
  assert.deepEqual(json.improvements, result.improvements);
});

test("slice 1 check 2: a removed check stays unmeasured, never a regression and never in the totals", () => {
  const before = file("0.8.0", once("intake", { kept: true, removed: true }), once("gone", { c: true }));
  const after = file("0.8.1", once("intake", { kept: true, added: false }));
  const result = compare(before, after);
  assert.deepEqual(counts(result), { "intake:kept": "1/1 → 1/1 unchanged" });
  assert.deepEqual(result.unmeasured, [
    { scenario: "intake", check: "removed", missingFrom: "after" },
    { scenario: "gone", check: "c", missingFrom: "after" },
    { scenario: "intake", check: "added", missingFrom: "before" },
  ]);
  assert.deepEqual(result.regressions, []);
  assert.deepEqual(result.summary.totalBefore, { passes: 1, runs: 1 });
  assert.deepEqual(result.summary.totalAfter, { passes: 1, runs: 1 });
  assert.equal(result.summary.totalHidesRegression, false);
  const text = format(result);
  assert.match(text, /^ {2}intake › removed: missing from after$/m);
  assert.doesNotMatch(text, /^Regressed:/m);
});

test("contrast: a plain drop in the total is a regression without the hidden-total warning", () => {
  const result = compare(file("0.8.0", once("intake", { c: true, d: true })), file("0.8.1", once("intake", { c: false, d: true })));
  assert.equal(result.summary.regressed, 1);
  assert.equal(result.summary.totalHidesRegression, false);
  assert.doesNotMatch(format(result), /hides them/);
});

test("runs with no with-kit arm add nothing and are counted; a with arm not ok still counts its saved checks", () => {
  const before = file("0.8.0", once("intake", { c: true }));
  const after = file("0.8.1", { name: "intake", verdict: "fail", arms: { without: arm({ c: true }) } }, { name: "slow", verdict: "fail", arms: { with: arm({ e: false }, "timeout") } });
  const result = compare(before, after);
  assert.equal(result.after.withArmMissing, 1);
  assert.equal(result.after.withArmNotOk, 1);
  assert.deepEqual(result.unmeasured, [{ scenario: "intake", check: "c", missingFrom: "after" }, { scenario: "slow", check: "e", missingFrom: "before" }]);
});

test("bad input is refused with exit 2, not reported as no change", () => {
  assert.equal(run("{ not json", file("0.8.1")).status, 2);
  const noRuns = run({ scenarios: [] }, file("0.8.1"));
  assert.equal(noRuns.status, 2);
  assert.match(noRuns.stderr, /expected an evals results file with "runs"/);
  const twice = file("0.8.0", once("intake", { c: true }));
  twice.runs[0].scenarios[0].arms.with.checks.push({ id: "c", pass: false });
  assert.match(run(twice, file("0.8.1")).stderr, /check c is listed twice/);
  const usage = spawnSync(process.execPath, [SCRIPT, "only-one.json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^usage: eval-check-delta\.mjs/);
});
