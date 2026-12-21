// #4001 slice 2 (M1), AC-12211139018-2: WHEN two build cases choose coordinate and one coordinate case chooses build
// THEN the two directions report two and one respectively. Runs the real scripts/lean/trigger-confusion.mjs with the
// README's command on the synthetic example in scripts/lean/examples/m1-try-trigger-confusion/ and checks its counts
// against a result worked out here from the input file, so a report that collapses both directions into one error
// count cannot pass on its exit code alone. Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-confusion.mjs");
const DIR = "scripts/lean/examples/m1-try-trigger-confusion";
const ARGS = [`${DIR}/results.json`];

const input = JSON.parse(readFileSync(join(REPO, DIR, "results.json"), "utf8"));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: misroutes per (expected, chosen) direction and correct picks, read from results.json. */
function expected() {
  const count = (exp, chosen) => input.cases.filter((c) => c.expected === exp && c.chosen === chosen).length;
  return {
    measured: input.cases.length,
    buildToCoordinate: count("build", "coordinate"),
    coordinateToBuild: count("coordinate", "build"),
    correctBuild: count("build", "build"),
  };
}

test("the example input is the case: synthetic, two build -> coordinate, one coordinate -> build, one correct", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.deepEqual(expected(), { measured: 4, buildToCoordinate: 2, coordinateToBuild: 1, correctBuild: 1 });
});

test("AC-12211139018-2: --json reports the two directions as two and one, not one combined error count", () => {
  const r = JSON.parse(run(["--json"]));
  const e = expected();
  assert.equal(r.measured, e.measured);
  assert.equal(r.unavailable, 0);
  assert.equal(r.unknown, 0);
  assert.deepEqual(r.confused, [
    { expected: "build", chosen: "coordinate", count: e.buildToCoordinate },
    { expected: "coordinate", chosen: "build", count: e.coordinateToBuild },
  ]);
  assert.deepEqual(r.correct, { build: e.correctBuild });
  // The two directions stay apart: no single row holds the combined three errors.
  assert.ok(r.confused.every((p) => p.count < e.buildToCoordinate + e.coordinateToBuild), "directions are not merged");
  const total = r.confused.reduce((a, p) => a + p.count, 0) + Object.values(r.correct).reduce((a, b) => a + b, 0);
  assert.equal(total, r.measured, "misroutes plus correct picks reconcile with the measured cases");
});

test("AC-12211139018-2: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /^Trigger confusion from 4 measured cases \(0 unavailable, not scored\)\.$/m);
  assert.match(text, /^\| build \| coordinate \| 2 \|$/m);
  assert.match(text, /^\| coordinate \| build \| 1 \|$/m);
  assert.match(text, /^Correct selections: 1$/m);
  assert.match(text, /^- build: 1$/m);
  assert.doesNotMatch(text, /case-\d/, "output holds names and counts only");
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/trigger-confusion.mjs ${ARGS.join(" ")}`), "README command matches");
});
