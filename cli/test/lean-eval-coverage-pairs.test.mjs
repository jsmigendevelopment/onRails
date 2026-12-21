// Tests for scripts/lean/eval-coverage-pairs.mjs (#3293 slice 1): shared, one-sided and explicitly skipped tasks between
// two saved eval results files, from scenario names and optedOut records. Synthetic { runs } files only; no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { evalCoveragePairs, format } from "../../scripts/lean/eval-coverage-pairs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-coverage-pairs.mjs", import.meta.url));
const arm = () => ({ status: "ok", checks: [{ id: "c", pass: true }], durationMs: 1000, costUsd: 0.01, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } });
const one = (name, extra = {}) => ({ name, verdict: "pass", arms: { with: arm(), without: arm() }, ...extra });
const repeated = (name, k, extra = {}) => ({ name, verdict: "pass", repeat: k, runs: Array.from({ length: k }, () => ({ verdict: "pass", arms: { with: arm(), without: arm() } })), ...extra });
const file = (...runs) => ({ runs });
const entry = (scenarios, optedOut = [], extra = {}) => ({ model: "m", kitVersion: "0.8", scenarios, optedOut, ...extra });
const node = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
const byName = (r) => Object.fromEntries(r.tasks.map((t) => [t.name, t]));

test("AC-3293-1-1: scenario names split into shared and one-sided tasks", () => {
  const r = evalCoveragePairs(file(entry([one("alpha"), one("old")])), file(entry([one("alpha"), one("new")])));
  assert.deepEqual(r.shared, ["alpha"]);
  assert.deepEqual(r.beforeOnly, ["old"]);
  assert.deepEqual(r.afterOnly, ["new"]);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.totals, { tasks: 3, shared: 1, beforeOnly: 1, afterOnly: 1, skipped: 0 });
  assert.equal(byName(r).alpha.covered, true);
  assert.equal(byName(r).old.covered, false);
});

test("AC-3293-1-1: an optedOut record makes a task explicitly skipped, apart from one with no record", () => {
  const before = file(entry([one("alpha")], ["slow"]));
  const after = file(entry([one("alpha"), one("slow"), one("fresh")]));
  const r = evalCoveragePairs(before, after);
  assert.deepEqual(r.skipped, ["slow"]);
  assert.deepEqual(r.afterOnly, ["fresh"]);
  const t = byName(r);
  assert.equal(t.slow.before.status, "skipped");
  assert.equal(t.slow.after.status, "ran");
  assert.equal(t.fresh.before.status, "absent");
  assert.match(format(r), /^slow: skipped; before opted out, after ran 1x$/m);
  assert.match(format(r), /^fresh: afterOnly; before no record, after ran 1x$/m);
});

test("AC-3293-1-1: a task opted out on both sides is skipped, never shared", () => {
  const r = evalCoveragePairs(file(entry([one("alpha")], ["slow"])), file(entry([one("alpha")], ["slow"])));
  assert.deepEqual(r.skipped, ["slow"]);
  assert.equal(byName(r).slow.covered, false);
  assert.deepEqual([byName(r).slow.before.status, byName(r).slow.after.status], ["skipped", "skipped"]);
});

test("AC-3293-1-2: an opt-in scenario missing on one side never becomes a zero score", () => {
  const r = evalCoveragePairs(file(entry([one("alpha")], ["opt"])), file(entry([one("alpha"), one("opt", { verdict: "fail" })])));
  const before = byName(r).opt.before;
  assert.deepEqual(before, { status: "skipped", observations: null, repeats: null, verdicts: null });
  assert.deepEqual(byName(r).opt.after.verdicts, ["fail"]);
  const absent = evalCoveragePairs(file(entry([one("alpha")])), file(entry([one("alpha"), one("opt")])));
  assert.deepEqual(byName(absent).opt.before, { status: "absent", observations: null, repeats: null, verdicts: null });
});

test("AC-3293-1-2: duplicate repeats count as one covered task", () => {
  const before = file(entry([one("alpha")]));
  const after = file(entry([repeated("alpha", 3)], [], { repeat: 3 }), entry([repeated("alpha", 2)], [], { repeat: 2 }));
  const r = evalCoveragePairs(before, after);
  assert.equal(r.tasks.length, 1);
  assert.deepEqual(r.totals, { tasks: 1, shared: 1, beforeOnly: 0, afterOnly: 0, skipped: 0 });
  const t = byName(r).alpha;
  assert.deepEqual([t.before.repeats, t.after.repeats], [1, 5]);
  assert.deepEqual([t.before.observations, t.after.observations], [1, 2]);
  assert.match(format(r), /^tasks 1: shared 1, before only 0, after only 0, skipped 0$/m);
});

test("a name that ran in one run of a file and was opted out in another still ran on that side", () => {
  const before = file(entry([one("alpha")], ["opt"]), entry([one("alpha"), one("opt")]));
  const r = evalCoveragePairs(before, file(entry([one("alpha"), one("opt")])));
  assert.deepEqual(r.shared, ["alpha", "opt"]);
  assert.equal(byName(r).opt.before.status, "ran");
});

test("a run with no optedOut record reads as nothing skipped; verdicts are reported, never changed", () => {
  const legacy = { runs: [{ model: "m", kitVersion: "0.7", scenarios: [one("alpha", { verdict: "no-difference" })] }] };
  const r = evalCoveragePairs(legacy, file(entry([one("alpha")])));
  assert.deepEqual(r.shared, ["alpha"]);
  assert.deepEqual(byName(r).alpha.before.verdicts, ["no-difference"]);
});

test("CLI: --json prints the result; bad input exits 2 naming a field path, not a value", () => {
  const dir = tmp("eval-coverage-pairs-");
  put(dir, "before.json", JSON.stringify(file(entry([one("alpha")], ["opt"]))));
  put(dir, "after.json", JSON.stringify(file(entry([one("alpha"), one("opt")]))));
  put(dir, "bad.json", JSON.stringify(file(entry([one("alpha")], [42]))));
  put(dir, "badname.json", JSON.stringify(file(entry([{ name: 7, secret: "secret-value" }]))));
  const ok = node("--json", `${dir}/before.json`, `${dir}/after.json`);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout).skipped, ["opt"]);
  const text = node(`${dir}/before.json`, `${dir}/after.json`);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /tasks 2: shared 1, before only 0, after only 0, skipped 1/);
  const bad = node(`${dir}/before.json`, `${dir}/bad.json`);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /after: runs\[0\]\.optedOut\[0\] is not a string/);
  const badName = node(`${dir}/badname.json`, `${dir}/after.json`);
  assert.equal(badName.status, 2);
  assert.match(badName.stderr, /before: runs\[0\]\.scenarios\[0\]\.name is not a string/);
  assert.doesNotMatch(badName.stderr, /secret-value/);
  assert.equal(node(`${dir}/before.json`).status, 2);
  assert.equal(node(`${dir}/before.json`, `${dir}/nope.json`).status, 2);
});
