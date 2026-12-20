// Tests for scripts/lean/eval-limit-pairs.mjs (#3293 slice 3): maxTurns, timeoutSec and maxBudgetUsd compared for the
// scenarios two saved eval results files share. Synthetic { runs } files only; no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { evalLimitPairs, format } from "../../scripts/lean/eval-limit-pairs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-limit-pairs.mjs", import.meta.url));
const RUN_LIMITS = { maxTurns: 12, timeoutSec: 240, maxBudgetUsd: 0.5, maxRuns: 40 };
const arm = () => ({ status: "ok", checks: [{ id: "c", pass: true }], durationMs: 1000, costUsd: 0.01, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } });
const one = (name, extra = {}) => ({ name, verdict: "pass", arms: { with: arm(), without: arm() }, ...extra });
const repeated = (name, k, extra = {}) => ({ name, verdict: "pass", repeat: k, runs: Array.from({ length: k }, () => ({ verdict: "pass", arms: { with: arm(), without: arm() } })), ...extra });
const file = (...runs) => ({ runs });
const entry = (scenarios, limits = RUN_LIMITS, extra = {}) => ({ model: "m", kitVersion: "0.8", ...(limits ? { limits } : {}), scenarios, ...extra });
const LIMITS_ALL = ["maxTurns", "timeoutSec", "maxBudgetUsd"];
const node = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-3293-3-1: identical limits on a shared scenario are comparable", () => {
  const r = evalLimitPairs(file(entry([one("alpha")])), file(entry([one("alpha")])));
  assert.equal(r.totals.shared, 1);
  assert.deepEqual(r.scenarios[0].changed, []);
  assert.deepEqual(r.scenarios[0].missing, []);
  assert.equal(r.scenarios[0].comparable, true);
  assert.deepEqual(r.scenarios[0].limits.maxTurns, { status: "same", before: [12], after: [12] });
});

test("AC-3293-3-1: each limit is compared on its own and the one that changed is named", () => {
  const before = file(entry([one("alpha"), one("beta"), one("gamma")]));
  const after = file(entry([one("alpha", { limits: { maxTurns: 30 } }), one("beta", { limits: { maxBudgetUsd: 1 } }), one("gamma")]));
  const r = evalLimitPairs(before, after);
  const by = Object.fromEntries(r.scenarios.map((s) => [s.name, s]));
  assert.deepEqual(by.alpha.changed, ["maxTurns"]);
  assert.deepEqual(by.alpha.limits.maxTurns, { status: "changed", before: [12], after: [30] });
  assert.equal(by.alpha.limits.timeoutSec.status, "same");
  assert.deepEqual(by.beta.changed, ["maxBudgetUsd"]);
  assert.equal(by.gamma.comparable, true);
  assert.deepEqual(r.totals, { shared: 3, comparable: 1, changed: 2, missing: 0 });
});

test("AC-3293-3-1: a run-level limit change applies to every scenario that has no limit of its own", () => {
  const before = file(entry([one("alpha"), one("beta", { limits: { maxTurns: 20 } })]));
  const after = file(entry([one("alpha"), one("beta", { limits: { maxTurns: 20 } })], { ...RUN_LIMITS, maxTurns: 16 }));
  const r = evalLimitPairs(before, after);
  assert.deepEqual(r.scenarios.map((s) => [s.name, s.changed]), [["alpha", ["maxTurns"]], ["beta", []]]);
});

test("AC-3293-3-2: a changed timeout is visible even when both arms passed", () => {
  const r = evalLimitPairs(file(entry([one("alpha")])), file(entry([one("alpha", { limits: { timeoutSec: 600 } })])));
  const s = r.scenarios[0];
  assert.equal(s.bothPassed, true);
  assert.equal(s.comparable, false);
  assert.deepEqual(s.changed, ["timeoutSec"]);
  assert.match(format(r), /^alpha: not comparable; timeoutSec changed 240 -> 600 \(both arms passed\)$/m);
});

test("AC-3293-3-2: a missing limits record cannot prove comparable conditions", () => {
  const r = evalLimitPairs(file(entry([one("alpha")], null)), file(entry([one("alpha")])));
  const s = r.scenarios[0];
  assert.equal(s.comparable, false);
  assert.deepEqual(s.missing, LIMITS_ALL);
  assert.deepEqual(s.limits.timeoutSec, { status: "missing", before: [null], after: [240] });
  assert.equal(r.totals.missing, 1);
  assert.match(format(r), /timeoutSec missing none -> 240/);
});

test("AC-3293-3-2: one missing limit on both sides is still not proof, and the others are still compared", () => {
  const partial = { maxTurns: 12, timeoutSec: 240 };
  const r = evalLimitPairs(file(entry([one("alpha")], partial)), file(entry([one("alpha")], partial)));
  const s = r.scenarios[0];
  assert.equal(s.comparable, false);
  assert.deepEqual(s.missing, ["maxBudgetUsd"]);
  assert.deepEqual(s.changed, []);
  assert.equal(s.limits.maxTurns.status, "same");
});

test("one-shot and repeated runs: repeats are counted and share their scenario's limits", () => {
  const before = file(entry([one("alpha")]));
  const after = file(entry([repeated("alpha", 3)], RUN_LIMITS, { repeat: 3 }));
  const s = evalLimitPairs(before, after).scenarios[0];
  assert.equal(s.comparable, true);
  assert.deepEqual(s.repeats, { before: 1, after: 3 });
  assert.deepEqual(s.observations, { before: 1, after: 1 });
});

test("several runs in one file: a limit that differs between them is a change, not a pick", () => {
  const before = file(entry([one("alpha")]), entry([one("alpha", { limits: { timeoutSec: 300 } })]));
  const after = file(entry([one("alpha")]));
  const s = evalLimitPairs(before, after).scenarios[0];
  assert.deepEqual(s.changed, ["timeoutSec"]);
  assert.deepEqual(s.limits.timeoutSec, { status: "changed", before: [240, 300], after: [240] });
  assert.deepEqual(s.observations, { before: 2, after: 1 });
});

test("only shared scenarios are compared; the rest are counted, and verdicts are reported, never changed", () => {
  const before = file(entry([one("alpha", { verdict: "fail" }), one("only-before")]));
  const after = file(entry([one("alpha"), one("only-after"), one("also-after")]));
  const r = evalLimitPairs(before, after);
  assert.deepEqual(r.scenarios.map((s) => s.name), ["alpha"]);
  assert.deepEqual(r.notCompared, { beforeOnly: 1, afterOnly: 2 });
  assert.deepEqual(r.scenarios[0].verdicts, { before: ["fail"], after: ["pass"] });
  assert.equal(r.scenarios[0].bothPassed, false);
});

test("CLI: --json prints the result; bad input exits 2 naming a field path, not a value", () => {
  const dir = tmp("eval-limit-pairs-");
  put(dir, "before.json", JSON.stringify(file(entry([one("alpha")]))));
  put(dir, "after.json", JSON.stringify(file(entry([one("alpha", { limits: { timeoutSec: 600 } })]))));
  put(dir, "bad.json", JSON.stringify(file(entry([one("alpha", { limits: { timeoutSec: "secret-value" } })]))));
  const ok = node("--json", `${dir}/before.json`, `${dir}/after.json`);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout).scenarios[0].changed, ["timeoutSec"]);
  const text = node(`${dir}/before.json`, `${dir}/after.json`);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /shared 1: same limits 0, a limit changed 1, a limit missing 0/);
  const bad = node(`${dir}/before.json`, `${dir}/bad.json`);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /after: runs\[0\]\.scenarios\[0\]: limits\.timeoutSec is not a number/);
  assert.doesNotMatch(bad.stderr, /secret-value/);
  assert.equal(node(`${dir}/before.json`).status, 2);
  assert.equal(node(`${dir}/before.json`, `${dir}/nope.json`).status, 2);
});
