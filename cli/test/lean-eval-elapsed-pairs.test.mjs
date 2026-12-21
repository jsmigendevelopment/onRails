// Tests for scripts/lean/eval-elapsed-pairs.mjs (#3292 slice 3): median with-kit durationMs of successful attempts
// per scenario and model, before and after, from two saved eval results files. Synthetic input only; no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { InputError, elapsedPairs, main, median, table } from "../../scripts/lean/eval-elapsed-pairs.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-elapsed-pairs.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

const checks = (pass) => [{ id: "a", pass: true }, { id: "b", pass }];
/** One arm record as evals/run.mjs saves it. */
const arm = (durationMs, pass = true, status = "ok") => ({ status, checks: checks(pass), durationMs, costUsd: 0.1,
  seconds: Math.round(durationMs / 100) / 10, tokens: { input: 1000, output: 10, cacheRead: 500, cacheWrite: 50 } });
/** A one-shot scenario (no --repeat): { name, arms }. */
const once = (name, w) => ({ name, verdict: "pass", arms: { with: w, without: arm(1, false) } });
/** A repeated scenario (--repeat k): { name, runs: [{ arms }] }. */
const repeated = (name, ws) => ({ name, verdict: "pass", repeat: ws.length,
  runs: ws.map((w) => ({ verdict: "pass", arms: { with: w, without: arm(1, false) } })) });
const file = (scenarios, model = "opus") => ({ runs: [{ model, kitVersion: "0.8.0", scenarios }] });

function paths(before, after) {
  const dir = tmp("onrails-lean-eval-elapsed-pairs-");
  put(dir, "before.json", JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return [join(dir, "before.json"), join(dir, "after.json")];
}

test("median of a list: odd, even and empty", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
});

test("each matched scenario reports the median duration of successes and the change in seconds", () => {
  const before = file([repeated("build", [arm(60000), arm(80000)]), once("review", arm(30000))]);
  const after = file([repeated("build", [arm(50000), arm(40000), arm(45000)]), once("review", arm(33000))]);
  const out = run("--json", ...paths(before, after));
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.arm, "with");
  assert.equal(r.metric, "durationMs");
  assert.equal(r.statistic, "median");
  assert.match(r.note, /not the 24-hour production samples/);
  assert.deepEqual(r.pairs[0], {
    scenario: "build", model: "opus",
    before: { attempts: 2, completions: 2, successes: 2, failed: 0, timedOut: 0, measured: 2, medianMs: 70000, medianSec: 70 },
    after: { attempts: 3, completions: 3, successes: 3, failed: 0, timedOut: 0, measured: 3, medianMs: 45000, medianSec: 45 },
    matched: true, changeSec: -25, changePct: -35.71,
  });
  assert.equal(r.pairs[1].changeSec, 3);
  assert.deepEqual(r.matched, { pairs: 2, unmatched: 0, meanBeforeSec: 50, meanAfterSec: 39, changeSec: -11,
    timedOut: { before: 0, after: 0 } });
});

test("uneven repeat counts and one slow outlier: the median ignores the outlier", () => {
  // before: 1 run; after: 5 runs with one 20-minute outlier. A mean would read +211.6 s; the median reads -10 s.
  const before = file([once("t", arm(100000))]);
  const after = file([repeated("t", [arm(90000), arm(1200000), arm(85000), arm(95000), arm(88000)])]);
  const [p] = elapsedPairs(before, after).pairs;
  assert.equal(p.before.measured, 1);
  assert.equal(p.after.measured, 5);
  assert.equal(p.after.medianMs, 90000);
  assert.equal(p.changeSec, -10);
  // even count after (4 runs, outlier included): median is the mean of the middle two.
  const [q] = elapsedPairs(before, file([repeated("t", [arm(80000), arm(900000), arm(90000), arm(100000)])])).pairs;
  assert.equal(q.after.medianMs, 95000);
  assert.equal(q.changeSec, -5);
});

test("timed-out attempts are shown apart from completions and never enter the median", () => {
  const before = file([once("t", arm(100000))]);
  // after: two quick timeouts (one with durationMs 0, as claude.mjs records an early kill), one failed completion,
  // two successes.
  const after = file([repeated("t", [arm(0, true, "timeout"), arm(5000, false, "timeout"), arm(10000, false),
    arm(120000), arm(140000)])]);
  const r = elapsedPairs(before, after);
  const [p] = r.pairs;
  assert.deepEqual(p.after, { attempts: 5, completions: 3, successes: 2, failed: 1, timedOut: 2, measured: 2,
    medianMs: 130000, medianSec: 130 });
  assert.equal(p.changeSec, 30);
  assert.deepEqual(r.matched.timedOut, { before: 0, after: 2 });
  assert.match(table(r), /Timed out: 0 before, 2 after, not counted as completions\./);
  assert.match(table(r), /\| t \| opus \| 100 s \(n=1, 1\/1 completions succeeded\) \| 130 s \(n=2, 2\/3 completions succeeded\) \| \+30 s \(\+30%\) \| 0\/2 \|/);
  // only timeouts after: no success, so no faster finish.
  const [q] = elapsedPairs(before, file([repeated("t", [arm(1000, true, "timeout"), arm(2000, true, "timeout")])])).pairs;
  assert.equal(q.matched, false);
  assert.equal(q.unmatched, "no success after");
  assert.equal(q.after.completions, 0);
  assert.equal(q.changeSec, null);
});

test("a scenario only one file holds stays outside the matched change; missing durations are unmeasured", () => {
  const noTime = arm(0); delete noTime.durationMs;
  const before = { runs: [file([once("x", arm(10000))]).runs[0], file([once("x", arm(30000))]).runs[0],
    file([once("x", arm(5000))], "sonnet").runs[0]] };
  const after = file([repeated("x", [arm(15000), noTime]), repeated("flood", Array.from({ length: 30 }, () => arm(1000)))]);
  const r = elapsedPairs(before, after);
  assert.deepEqual(r.pairs.map((p) => [p.scenario, p.model, p.before?.medianSec ?? null, p.after?.medianSec ?? null, p.changeSec]), [
    ["flood", "opus", null, 1, null],
    ["x", "opus", 20, 15, -5],
    ["x", "sonnet", 5, null, null],
  ]);
  assert.equal(r.pairs[0].unmatched, "only in after");
  assert.equal(r.pairs[1].after.measured, 1);
  assert.equal(r.pairs[1].after.successes, 2);
  assert.equal(r.pairs[2].unmatched, "only in before");
  assert.deepEqual([r.matched.pairs, r.matched.unmatched, r.matched.changeSec], [1, 2, -5]);
});

test("the table states the matched change in seconds", () => {
  const out = run(...paths(file([once("build", arm(60000))]), file([once("build", arm(45000))])));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Matched pairs: 1, unmatched: 0\. Matched change: -15 s \(60 s before, 45 s after\)\./);
  assert.match(out.stdout, /\| build \| opus \| 60 s \(n=1, 1\/1 completions succeeded\) \| 45 s \(n=1, 1\/1 completions succeeded\) \| -15 s \(-25%\) \| 0\/0 \|/);
});

test("bad arguments and input exit 2 with a reason", () => {
  assert.equal(run("--json").status, 2);
  const [b] = paths(file([]), file([]));
  assert.match(run(b).stderr, /usage/);
  const dir = tmp("onrails-lean-eval-elapsed-pairs-bad-");
  put(dir, "bad.json", "{\"nope\":1}");
  const out = run(join(dir, "bad.json"), b);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /before: not a saved eval results file/);
  assert.throws(() => main(["a.json"]), InputError);
});
