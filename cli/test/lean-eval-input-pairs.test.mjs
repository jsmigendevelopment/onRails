// Tests for scripts/lean/eval-input-pairs.mjs (#3292 slice 1): mean with-kit input tokens of successful attempts per
// scenario and model, before and after, from two saved eval results files. Synthetic input only; no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { InputError, inputPairs, main, table } from "../../scripts/lean/eval-input-pairs.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-input-pairs.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

const checks = (pass) => [{ id: "a", pass: true }, { id: "b", pass }];
/** One arm record as evals/run.mjs saves it. */
const arm = (input, pass = true, status = "ok") => ({ status, checks: checks(pass), durationMs: 1000, costUsd: 0.1,
  tokens: { input, output: 10, cacheRead: 500, cacheWrite: 50 } });
/** A one-shot scenario (no --repeat): { name, arms }. */
const once = (name, w) => ({ name, verdict: "pass", arms: { with: w, without: arm(99999, false) } });
/** A repeated scenario (--repeat k): { name, runs: [{ arms }] }. */
const repeated = (name, ws) => ({ name, verdict: "pass", repeat: ws.length,
  runs: ws.map((w) => ({ verdict: "pass", arms: { with: w, without: arm(99999, false) } })) });
const file = (scenarios, model = "opus") => ({ runs: [{ model, kitVersion: "0.8.0", scenarios }] });

function paths(before, after) {
  const dir = tmp("onrails-lean-eval-input-pairs-");
  put(dir, "before.json", JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return [join(dir, "before.json"), join(dir, "after.json")];
}

test("each common scenario and model compares mean input tokens of successes, with sample sizes", () => {
  const before = file([repeated("build", [arm(1000), arm(2000)]), once("review", arm(800))]);
  const after = file([repeated("build", [arm(900), arm(1100), arm(1300)]), once("review", arm(600))]);
  const out = run("--json", ...paths(before, after));
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.arm, "with");
  assert.equal(r.metric, "tokens.input");
  assert.match(r.note, /not the 24-hour production samples/);
  assert.deepEqual(r.pairs[0], {
    scenario: "build", model: "opus",
    before: { attempts: 2, failed: 0, successes: 2, measured: 2, meanInput: 1500 },
    after: { attempts: 3, failed: 0, successes: 3, measured: 3, meanInput: 1100 },
    matched: true, change: -400, changePct: -26.67,
  });
  assert.equal(r.pairs[1].change, -200);
  assert.deepEqual(r.matched, { pairs: 2, unmatched: 0, meanBefore: 1150, meanAfter: 850, change: -300 });
});

test("a failed attempt never counts as a cheaper success", () => {
  // after: the cheap attempts failed a check or timed out; only the 1200-token success is averaged.
  const before = file([once("t", arm(1000))]);
  const after = file([repeated("t", [arm(10, false), arm(20, true, "timeout"), arm(1200)])]);
  const [p] = inputPairs(before, after).pairs;
  assert.deepEqual(p.after, { attempts: 3, failed: 2, successes: 1, measured: 1, meanInput: 1200 });
  assert.equal(p.change, 200);
  // only failures after: no success to compare, so no cheaper result at all.
  const [q] = inputPairs(before, file([repeated("t", [arm(10, false), arm(20, false)])])).pairs;
  assert.equal(q.matched, false);
  assert.equal(q.unmatched, "no success after");
  assert.equal(q.change, null);
});

test("a new high-volume scenario stays outside the matched delta", () => {
  const before = file([once("build", arm(1000))]);
  const after = file([once("build", arm(800)), repeated("flood", Array.from({ length: 50 }, () => arm(100)))]);
  const r = inputPairs(before, after);
  assert.deepEqual(r.matched, { pairs: 1, unmatched: 1, meanBefore: 1000, meanAfter: 800, change: -200 });
  const flood = r.pairs.find((p) => p.scenario === "flood");
  assert.equal(flood.before, null);
  assert.equal(flood.after.successes, 50);
  assert.equal(flood.unmatched, "only in after");
  assert.match(table(r), /\| flood \| opus \| not run \| 100 \(n=50, 50\/50 succeeded\) \| not matched: only in after \|/);
});

test("repeated runs across appended entries and models group by scenario and model; missing tokens are unmeasured", () => {
  const before = { runs: [file([once("x", arm(1000))]).runs[0], file([once("x", arm(3000))]).runs[0],
    file([once("x", arm(5000))], "sonnet").runs[0]] };
  const noTokens = { ...arm(0) }; delete noTokens.tokens;
  const after = file([repeated("x", [arm(1000), noTokens])]);
  const r = inputPairs(before, after);
  assert.deepEqual(r.pairs.map((p) => [p.scenario, p.model, p.before?.meanInput ?? null, p.after?.meanInput ?? null, p.change]), [
    ["x", "opus", 2000, 1000, -1000],
    ["x", "sonnet", 5000, null, null],
  ]);
  assert.deepEqual(r.pairs[0].after, { attempts: 2, failed: 0, successes: 2, measured: 1, meanInput: 1000 });
  assert.equal(r.pairs[1].unmatched, "only in before");
});

test("the table states the matched delta and each pair's change", () => {
  const out = run(...paths(file([once("build", arm(2000))]), file([once("build", arm(1500))])));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Matched pairs: 1, unmatched: 0\. Matched delta: -500 tokens \(2,000 before, 1,500 after\)\./);
  assert.match(out.stdout, /\| build \| opus \| 2,000 \(n=1, 1\/1 succeeded\) \| 1,500 \(n=1, 1\/1 succeeded\) \| -500 \(-25%\) \|/);
});

test("bad arguments and input exit 2 with a reason", () => {
  assert.equal(run("--json").status, 2);
  const [b] = paths(file([]), file([]));
  assert.match(run(b).stderr, /usage/);
  const dir = tmp("onrails-lean-eval-input-pairs-bad-");
  put(dir, "bad.json", "{\"nope\":1}");
  const out = run(join(dir, "bad.json"), b);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /before: not a saved eval results file/);
  assert.throws(() => main(["a.json"]), InputError);
});
