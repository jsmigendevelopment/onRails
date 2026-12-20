// Tests for scripts/lean/eval-attempt-gaps.mjs (#3293 slice 4): planned repeats reconciled with the runs two saved eval
// results files hold, split into complete, single-arm, unsuccessful and absent. Synthetic { runs } files only; no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { evalAttemptGaps, format } from "../../scripts/lean/eval-attempt-gaps.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-attempt-gaps.mjs", import.meta.url));
const arm = (status = "ok") => ({ status, checks: [{ id: "c", pass: status === "ok" }], durationMs: 1000, costUsd: 0.01, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } });
const pair = (w = "ok", o = "ok", verdict = "pass") => ({ verdict, arms: { with: arm(w), without: arm(o) } });
const one = (name, run = pair()) => ({ name, verdict: run.verdict, arms: run.arms });
const repeated = (name, k, runs) => ({ name, verdict: "pass", repeat: k, runs });
const file = (...runs) => ({ runs });
const entry = (scenarios, extra = {}) => ({ model: "m", kitVersion: "0.8", scenarios, ...extra });
const node = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-3293-4-1: declared repeats and recorded runs are compared per scenario, split into the three groups", () => {
  const before = file(entry([repeated("alpha", 3, [pair(), pair("ok", "timeout"), pair("error", "timeout", "fail")])], { repeat: 3 }));
  const after = file(entry([repeated("alpha", 3, [pair(), pair(), pair()])], { repeat: 3 }));
  const r = evalAttemptGaps(before, after);
  const s = r.scenarios[0];
  assert.deepEqual(
    { planned: s.before.planned, recorded: s.before.recorded, complete: s.before.complete, singleArm: s.before.singleArm, unsuccessful: s.before.unsuccessful, absent: s.before.absent },
    { planned: 3, recorded: 3, complete: 1, singleArm: 1, unsuccessful: 1, absent: 0 },
  );
  assert.equal(s.after.complete, 3);
  assert.equal(s.completePairs, 1);
  assert.equal(s.gaps, true);
});

test("AC-3293-4-1: an arm with no record counts as a single arm, not a complete pair", () => {
  const before = file(entry([repeated("alpha", 2, [pair(), { verdict: "fail", arms: { with: arm() } }])]));
  const s = evalAttemptGaps(before, file(entry([]))).scenarios[0];
  assert.equal(s.before.complete, 1);
  assert.equal(s.before.singleArm, 1);
  assert.equal(s.after, null);
  assert.equal(s.completePairs, 0);
});

test("AC-3293-4-2: a declared three with one complete pair and one partial leaves one absent", () => {
  const before = file(entry([repeated("alpha", 3, [pair(), pair("ok", "timeout", "fail")])], { repeat: 3 }));
  const s = evalAttemptGaps(before, before).scenarios[0];
  assert.equal(s.before.planned, 3);
  assert.equal(s.before.recorded, 2);
  assert.equal(s.before.complete, 1);
  assert.equal(s.before.singleArm, 1);
  assert.equal(s.before.unsuccessful, 0);
  assert.equal(s.before.absent, 1);
  assert.match(format(evalAttemptGaps(before, before)), /^alpha: before planned 3, complete 1, single arm 1, unsuccessful 0, absent 1;/m);
});

test("AC-3293-4-2: all three groups are reported and no verdict is made up for an absent repeat", () => {
  const before = file(entry([repeated("alpha", 4, [pair(), pair("timeout", "ok", "fail"), pair("error", "error", "fail")])]));
  const r = evalAttemptGaps(before, before);
  const s = r.scenarios[0];
  assert.deepEqual(s.before.verdicts, ["pass", "fail", "fail"]);
  assert.equal(s.before.verdicts.length, s.before.recorded);
  assert.equal(s.before.absent, 1);
  for (const key of ["complete", "singleArm", "unsuccessful", "absent"]) assert.ok(key in r.totals.before, key);
  assert.equal("verdict" in s, false);
  assert.match(format(r), /complete 1, single arm 1, unsuccessful 1, absent 1/);
});

test("one-shot runs: a scenario without --repeat plans one run and records it as it was", () => {
  const before = file(entry([one("alpha"), one("beta", pair("timeout", "timeout", "fail"))]));
  const after = file(entry([one("alpha"), one("beta")]));
  const r = evalAttemptGaps(before, after);
  const by = Object.fromEntries(r.scenarios.map((s) => [s.name, s]));
  assert.deepEqual([by.alpha.before.planned, by.alpha.before.complete, by.alpha.before.absent], [1, 1, 0]);
  assert.equal(by.alpha.gaps, false);
  assert.equal(by.alpha.completePairs, 1);
  assert.equal(by.beta.before.unsuccessful, 1);
  assert.equal(by.beta.gaps, true);
  assert.equal(by.beta.completePairs, 0);
  assert.deepEqual([r.totals.scenarios, r.totals.withGaps, r.totals.completePairs], [2, 1, 1]);
});

test("the run's repeat is used when a scenario does not record its own, and extra runs are never negative absences", () => {
  const before = file(entry([{ name: "alpha", verdict: "pass", runs: [pair(), pair()] }], { repeat: 2 }));
  const after = file(entry([repeated("alpha", 1, [pair(), pair()])]));
  const s = evalAttemptGaps(before, after).scenarios[0];
  assert.deepEqual([s.before.planned, s.before.absent, s.before.extra], [2, 0, 0]);
  assert.deepEqual([s.after.planned, s.after.absent, s.after.extra], [1, 0, 1]);
});

test("several runs in one file add up for a scenario; one-sided scenarios are listed, not dropped", () => {
  const before = file(entry([one("alpha")]), entry([repeated("alpha", 2, [pair()])], { repeat: 2 }));
  const after = file(entry([one("only-after")]));
  const r = evalAttemptGaps(before, after);
  const by = Object.fromEntries(r.scenarios.map((s) => [s.name, s]));
  assert.deepEqual([by.alpha.before.planned, by.alpha.before.recorded, by.alpha.before.absent], [3, 2, 1]);
  assert.equal(by.alpha.after, null);
  assert.equal(by["only-after"].before, null);
  assert.equal(by["only-after"].gaps, true);
  assert.match(format(r), /^only-after: before not in this file;/m);
});

test("CLI: --json prints the result; bad input exits 2 naming a field path, not a value", () => {
  const dir = tmp("eval-attempt-gaps-");
  put(dir, "before.json", JSON.stringify(file(entry([repeated("alpha", 3, [pair(), pair("ok", "timeout", "fail")])]))));
  put(dir, "after.json", JSON.stringify(file(entry([one("alpha")]))));
  put(dir, "bad.json", JSON.stringify(file(entry([{ ...one("alpha"), repeat: "secret-value" }]))));
  const ok = node("--json", `${dir}/before.json`, `${dir}/after.json`);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).scenarios[0].before.absent, 1);
  const text = node(`${dir}/before.json`, `${dir}/after.json`);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /scenarios 1, with gaps 1, complete pairs 1;/);
  const bad = node(`${dir}/before.json`, `${dir}/bad.json`);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /after: runs\[0\]\.scenarios\[0\]\.repeat is not a positive whole number/);
  assert.doesNotMatch(bad.stderr, /secret-value/);
  assert.equal(node(`${dir}/before.json`).status, 2);
  assert.equal(node(`${dir}/before.json`, `${dir}/nope.json`).status, 2);
});
