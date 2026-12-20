// Tests for scripts/lean/eval-cost-pairs.mjs (#3292 slice 4): recorded with-kit cost per successful outcome, by task
// and revision, from two saved eval results files. Synthetic input only; no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { InputError, costPairs, main, table } from "../../scripts/lean/eval-cost-pairs.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-cost-pairs.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

const checks = (pass) => [{ id: "a", pass: true }, { id: "b", pass }];
/** One arm record as evals/run.mjs saves it. */
const arm = (costUsd, pass, status = "ok") => ({ status, checks: checks(pass), durationMs: 1000, costUsd,
  tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } });
/** A one-shot scenario (no --repeat): { name, arms }. */
const once = (name, w) => ({ name, verdict: "pass", arms: { with: w, without: arm(9, false) } });
/** A repeated scenario (--repeat k): { name, runs: [{ arms }] }. */
const repeated = (name, ws) => ({ name, verdict: "pass", repeat: ws.length,
  runs: ws.map((w) => ({ verdict: "pass", arms: { with: w, without: arm(9, false) } })) });
const file = (scenarios, model = "opus") => ({ runs: [{ model, kitVersion: "0.8.0", scenarios }] });

function paths(before, after) {
  const dir = tmp("onrails-lean-eval-cost-pairs-");
  put(dir, "before.json", JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return [join(dir, "before.json"), join(dir, "after.json")];
}

test("two attempts costing 1 and 2 with one success cost 3 per success; the failed one counts in spend", () => {
  const before = file([repeated("build", [arm(1, false), arm(2, true)])]);
  const after = file([once("build", arm(1.5, true))]);
  const out = run("--json", ...paths(before, after));
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.arm, "with");
  assert.match(r.note, /not the 24-hour production samples/);
  assert.deepEqual(r.tasks, [{
    task: "build", model: "opus",
    before: { attempts: 2, failed: 1, successes: 1, spendUsd: 3, costPerSuccessUsd: 3 },
    after: { attempts: 1, failed: 0, successes: 1, spendUsd: 1.5, costPerSuccessUsd: 1.5 },
    changeUsd: -1.5,
  }]);
});

test("a timed-out or failing-check attempt is spend, never a success", () => {
  const before = file([repeated("t", [arm(1, true, "timeout"), arm(1, false), arm(2, true)])]);
  const [t] = costPairs(before, file([])).tasks;
  assert.deepEqual(t.before, { attempts: 3, failed: 2, successes: 1, spendUsd: 4, costPerSuccessUsd: 4 });
  assert.equal(t.after, null);
  assert.equal(t.changeUsd, null);
});

test("a missing price leaves spend and rate unavailable; no successes leaves the rate unavailable", () => {
  const noPrice = { ...arm(1, true) }; delete noPrice.costUsd;
  const before = file([repeated("priced", [arm(1, true), arm(null, true)]), once("absent", noPrice)]);
  const after = file([repeated("priced", [arm(1, false), arm(2, false)]), once("absent", arm(1, true))]);
  const r = costPairs(before, after);
  const by = Object.fromEntries(r.tasks.map((t) => [t.task, t]));
  assert.deepEqual(by.priced.before, { attempts: 2, failed: 0, successes: 2, spendUsd: null, costPerSuccessUsd: null, unavailable: "missing price" });
  assert.deepEqual(by.priced.after, { attempts: 2, failed: 2, successes: 0, spendUsd: 3, costPerSuccessUsd: null, unavailable: "no successes" });
  assert.equal(by.priced.changeUsd, null);
  assert.equal(by.absent.before.costPerSuccessUsd, null);
  assert.equal(by.absent.after.costPerSuccessUsd, 1);
  assert.equal(by.absent.changeUsd, null);
  assert.match(table(r), /\| priced \| opus \| unavailable spent, 2\/2 succeeded, unavailable per success \(missing price\)/);
});

test("repeated runs across appended entries and models group by task, model and revision", () => {
  const before = { runs: [file([once("x", arm(1, true))]).runs[0], file([once("x", arm(3, true))]).runs[0],
    file([once("x", arm(5, true))], "sonnet").runs[0]] };
  const after = file([repeated("x", [arm(1, true), arm(1, true)]), once("new", arm(4, true))]);
  const r = costPairs(before, after);
  assert.deepEqual(r.tasks.map((t) => [t.task, t.model, t.before?.costPerSuccessUsd ?? null, t.after?.costPerSuccessUsd ?? null, t.changeUsd]), [
    ["new", "opus", null, 4, null],
    ["x", "opus", 2, 1, -1],
    ["x", "sonnet", 5, null, null],
  ]);
});

test("the table names the rate per task and the change", () => {
  const out = run(...paths(file([once("build", arm(2, true))]), file([once("build", arm(3, true))])));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /\| build \| opus \| \$2\.0000 spent, 1\/1 succeeded, \$2\.0000 per success \| \$3\.0000 spent, 1\/1 succeeded, \$3\.0000 per success \| \+\$1\.0000 \|/);
});

test("bad arguments and input exit 2 with a reason", () => {
  assert.equal(run("--json").status, 2);
  const [b] = paths(file([]), file([]));
  assert.match(run(b).stderr, /usage/);
  const dir = tmp("onrails-lean-eval-cost-pairs-bad-");
  put(dir, "bad.json", "{\"nope\":1}");
  const out = run(join(dir, "bad.json"), b);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /before: not a saved eval results file/);
  assert.throws(() => main(["a.json"]), InputError);
});
