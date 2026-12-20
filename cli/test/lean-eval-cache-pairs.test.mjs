// Tests for scripts/lean/eval-cache-pairs.mjs (#3292 slice 2): cacheRead, cacheWrite and input by revision on matched
// scenario and model pairs, from two saved eval results files. Synthetic input only; no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { InputError, cachePairs, main, table } from "../../scripts/lean/eval-cache-pairs.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-cache-pairs.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

/** One arm record as evals/run.mjs saves it. */
const arm = (input, cacheRead, cacheWrite, pass = true, status = "ok") => ({ status,
  checks: [{ id: "a", pass: true }, { id: "b", pass }], durationMs: 1000, costUsd: 1,
  tokens: { input, output: 10, cacheRead, cacheWrite } });
/** A one-shot scenario (no --repeat): { name, arms }. */
const once = (name, w) => ({ name, verdict: "pass", arms: { with: w, without: arm(1, 1, 1, false) } });
/** A repeated scenario (--repeat k): { name, runs: [{ arms }] }. */
const repeated = (name, ws) => ({ name, verdict: "pass", repeat: ws.length,
  runs: ws.map((w) => ({ verdict: "pass", arms: { with: w, without: arm(1, 1, 1, false) } })) });
const file = (scenarios, model = "opus") => ({ runs: [{ model, kitVersion: "0.8.0", scenarios }] });

function paths(before, after) {
  const dir = tmp("onrails-lean-eval-cache-pairs-");
  put(dir, "before.json", JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return [join(dir, "before.json"), join(dir, "after.json")];
}

test("an equal input count with higher cache reuse shows input unchanged and cacheRead up, each on its own", () => {
  const before = file([once("build", arm(100, 100, 50))]);
  const after = file([once("build", arm(100, 300, 50))]);
  const out = run("--json", ...paths(before, after));
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.arm, "with");
  assert.match(r.note, /not the 24-hour production samples/);
  assert.deepEqual(r.unmatched, []);
  assert.deepEqual(r.pairs, [{
    scenario: "build", model: "opus",
    before: { attempts: 1, successes: 1, failed: 0, input: 100, cacheRead: 100, cacheWrite: 50, reuseShare: 0.4 },
    after: { attempts: 1, successes: 1, failed: 0, input: 100, cacheRead: 300, cacheWrite: 50, reuseShare: 0.6667 },
    change: { input: 0, cacheRead: 200, cacheWrite: 0, reuseShare: 0.2667 },
  }]);
});

test("repeated runs average successful attempts only; a failed or timed-out attempt is counted apart", () => {
  const before = file([repeated("t", [arm(100, 0, 10), arm(300, 200, 30), arm(9999, 9999, 9999, false),
    arm(9999, 9999, 9999, true, "timeout")])]);
  const after = file([repeated("t", [arm(150, 400, 20), arm(150, 600, 20)])]);
  const [p] = cachePairs(before, after).pairs;
  assert.deepEqual(p.before, { attempts: 4, successes: 2, failed: 2, input: 200, cacheRead: 100, cacheWrite: 20, reuseShare: 0.3125 });
  assert.deepEqual(p.after, { attempts: 2, successes: 2, failed: 0, input: 150, cacheRead: 500, cacheWrite: 20, reuseShare: 0.7463 });
  assert.deepEqual(p.change, { input: -50, cacheRead: 400, cacheWrite: 0, reuseShare: 0.4338 });
});

test("missing cache data is unknown, never 0, and leaves that change unknown", () => {
  const noCache = arm(100, 0, 0); delete noCache.tokens.cacheRead; delete noCache.tokens.cacheWrite;
  const noTokens = arm(100, 0, 0); delete noTokens.tokens;
  const before = file([once("partial", noCache), once("none", noTokens), repeated("mixed", [arm(100, 50, 0), arm(100, null, 0)])]);
  const after = file([once("partial", arm(100, 200, 10)), once("none", arm(100, 200, 10)), once("mixed", arm(100, 50, 0))]);
  const r = cachePairs(before, after);
  const by = Object.fromEntries(r.pairs.map((p) => [p.scenario, p]));
  assert.deepEqual(by.partial.before, { attempts: 1, successes: 1, failed: 0, input: 100, cacheRead: null, cacheWrite: null,
    reuseShare: null, unknown: "missing cacheRead, cacheWrite" });
  assert.deepEqual(by.partial.change, { input: 0, cacheRead: null, cacheWrite: null, reuseShare: null });
  assert.equal(by.none.before.input, null);
  assert.equal(by.none.before.unknown, "missing input, cacheRead, cacheWrite");
  assert.deepEqual(by.none.change, { input: null, cacheRead: null, cacheWrite: null, reuseShare: null });
  assert.equal(by.mixed.before.cacheRead, null);
  assert.equal(by.mixed.change.input, 0);
  assert.equal(by.mixed.change.cacheRead, null);
  assert.match(table(r), /\| partial \| opus \| n=1\/1: input 100, cacheRead unknown, cacheWrite unknown, reuse unknown \(missing cacheRead, cacheWrite\)/);
});

test("no successes leaves every mean unknown", () => {
  const before = file([once("x", arm(100, 100, 0, false))]);
  const [p] = cachePairs(before, file([once("x", arm(100, 100, 0))])).pairs;
  assert.equal(p.before.successes, 0);
  assert.equal(p.before.unknown, "no successes");
  assert.deepEqual(p.change, { input: null, cacheRead: null, cacheWrite: null, reuseShare: null });
});

test("only scenario and model pairs both files ran are matched; the rest is listed apart", () => {
  const before = { runs: [file([once("x", arm(100, 0, 0))]).runs[0], file([once("x", arm(300, 0, 0))]).runs[0],
    file([once("x", arm(50, 0, 0))], "sonnet").runs[0]] };
  const after = file([repeated("x", [arm(100, 100, 0), arm(100, 100, 0)]), repeated("new", Array(20).fill(arm(1, 1000, 0)))]);
  const r = cachePairs(before, after);
  assert.deepEqual(r.pairs.map((p) => [p.scenario, p.model, p.before.input, p.after.input, p.change.input]), [["x", "opus", 200, 100, -100]]);
  assert.deepEqual(r.unmatched.map((u) => [u.scenario, u.model, u.only, u[u.only].successes]), [["new", "opus", "after", 20], ["x", "sonnet", "before", 1]]);
  assert.match(table(r), /Not matched[\s\S]*- new · opus: after only/);
});

test("the table shows each field by revision and the separate changes", () => {
  const out = run(...paths(file([once("build", arm(100, 100, 50))]), file([once("build", arm(100, 300, 50))])));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /\| build \| opus \| n=1\/1: input 100, cacheRead 100, cacheWrite 50, reuse 40% \| n=1\/1: input 100, cacheRead 300, cacheWrite 50, reuse 66\.67% \| 0 \| \+200 \| 0 \| \+26\.67 pts \|/);
});

test("bad arguments and input exit 2 with a reason", () => {
  assert.equal(run("--json").status, 2);
  const [b] = paths(file([]), file([]));
  assert.match(run(b).stderr, /usage/);
  const dir = tmp("onrails-lean-eval-cache-pairs-bad-");
  put(dir, "bad.json", "{\"nope\":1}");
  const out = run(join(dir, "bad.json"), b);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /before: not a saved eval results file/);
  assert.throws(() => main(["a.json"]), InputError);
});
