// #4001 slice 5 (M1), AC-12211139018-5: WHEN the kit passes a check in both samples and the comparison run changes from
// failing to passing THEN the lost win is attributed to the comparison run catching up. Runs the real
// scripts/lean/eval-control-delta.mjs with the README's command on the synthetic example in
// scripts/lean/examples/m1-try-eval-control-delta/ and checks its result against one worked out here from the two input
// files, so a wrong report cannot pass on its exit code alone. Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/eval-control-delta.mjs");
const DIR = "scripts/lean/examples/m1-try-eval-control-delta";
const ARGS = [`${DIR}/before.json`, `${DIR}/after.json`];

const read = (name) => JSON.parse(readFileSync(join(REPO, DIR, name), "utf8"));
const before = read("before.json");
const after = read("after.json");

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent reading of one file: check id -> { kit, control } for the single run of the single scenario. */
function arms(file) {
  const [entry] = file.runs;
  const [s] = entry.scenarios;
  const pass = (arm) => Object.fromEntries(arm.checks.map((c) => [c.id, c.pass]));
  const kit = pass(s.arms.with), control = pass(s.arms.without);
  return Object.fromEntries(Object.keys(kit).map((id) => [id, { kit: kit[id], control: control[id] }]));
}

test("the example input is the case: synthetic, kit green on both checks both times, comparison catches up on one", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.deepEqual(arms(before), { "opens-pr": { kit: true, control: false }, "runs-tests": { kit: true, control: false } });
  assert.deepEqual(arms(after), { "opens-pr": { kit: true, control: false }, "runs-tests": { kit: true, control: true } });
});

test("AC-12211139018-5: --json attributes the lost win to the comparison run catching up, not a kit failure", () => {
  const r = JSON.parse(run(["--json"]));
  const byId = Object.fromEntries(r.checks.map((c) => [c.check, c]));
  assert.equal(byId["runs-tests"].change, "win lost");
  assert.deepEqual(byId["runs-tests"].causes, ["control caught up"], "the kit stayed green, so it is not newly failing");
  assert.deepEqual(byId["runs-tests"].before, { paired: 1, wins: 1, ties: 0, losses: 0, withPasses: 1, withoutPasses: 0 });
  assert.deepEqual(byId["runs-tests"].after, { paired: 1, wins: 0, ties: 1, losses: 0, withPasses: 1, withoutPasses: 1 });
  assert.equal(byId["opens-pr"].change, "unchanged");
  assert.deepEqual(byId["opens-pr"].causes, []);
  assert.deepEqual(r.summary, { compared: 2, winsLost: 1, controlCaughtUp: 1, kitNewlyFailing: 0, winsGained: 0 });
  assert.deepEqual(r.unmeasured, []);
  const none = { armMissing: 0, armNotOk: 0, oneArmOnly: 0 };
  assert.deepEqual(r.before.excluded, none);
  assert.deepEqual(r.after.excluded, none);
});

test("AC-12211139018-5: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /^2 check\(s\) compared · 1 win\(s\) lost or shrank \(1 control caught up, 0 kit newly failing\) · 0 gained$/m);
  assert.match(text, /^ {2}synthetic-build › runs-tests: win lost; control caught up$/m);
  assert.match(text, /^ {4}before wins 1\/1, kit 1\/1, control 0\/1$/m);
  assert.match(text, /^ {4}after {2}wins 0\/1, kit 1\/1, control 1\/1$/m);
  assert.doesNotMatch(text, /kit newly failing;|opens-pr/, "no kit failure is reported and the steady win is not listed");
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/eval-control-delta.mjs ${ARGS.join(" ")}`), "README command matches");
});
