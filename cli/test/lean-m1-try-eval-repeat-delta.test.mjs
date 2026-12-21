// #4001 slice 4 (M1), AC-12211139018-4: WHEN three successes become two successes and a failure while both saved
// overall verdicts pass THEN the reduced consistency is visible with the failed repeat identified and the saved verdict
// intact. Runs the real scripts/lean/eval-repeat-delta.mjs with the README's command on the synthetic example in
// scripts/lean/examples/m1-try-eval-repeat-delta/ and checks its counts against a result worked out here from the input
// files, so a report that drops failed repeats under a pass cannot get through on its exit code alone.
// Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/eval-repeat-delta.mjs");
const DIR = "scripts/lean/examples/m1-try-eval-repeat-delta";
const ARGS = [`${DIR}/before.json`, `${DIR}/after.json`];
const NAME = "synthetic-build-picks-issue";

const load = (f) => JSON.parse(readFileSync(join(REPO, DIR, f), "utf8"));
const before = load("before.json");
const after = load("after.json");

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected counts for the one scenario, read straight from a results file. */
function expected(file) {
  const s = file.runs[0].scenarios[0];
  const verdicts = s.runs.map((r) => r.verdict);
  return {
    repeats: verdicts.length,
    successes: verdicts.filter((v) => v !== "fail").length,
    failedRuns: verdicts.flatMap((v, i) => (v === "fail" ? [i + 1] : [])),
    verdict: s.verdict,
  };
}

test("the example input is the case: synthetic, three clean repeats before, repeat 2 fails after, both saved verdicts pass", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.equal(before.synthetic, true);
  assert.equal(after.synthetic, true);
  assert.deepEqual(expected(before), { repeats: 3, successes: 3, failedRuns: [], verdict: "pass" });
  assert.deepEqual(expected(after), { repeats: 3, successes: 2, failedRuns: [2], verdict: "pass" });
});

test("AC-12211139018-4: --json shows the lost consistency, names failed repeat 2 and keeps both saved verdicts", () => {
  const r = JSON.parse(run(["--json"]));
  assert.deepEqual(r.summary, { compared: 1, consistencyFell: 1, concealed: 1, consistencyRose: 0 });
  assert.deepEqual(r.unmeasured, []);
  const [c] = r.scenarios;
  assert.equal(c.scenario, NAME);
  const b = expected(before);
  const a = expected(after);
  assert.equal(c.before.repeats, b.repeats);
  assert.equal(c.before.successes, b.successes);
  assert.deepEqual(c.before.failedRuns, b.failedRuns);
  assert.equal(c.after.repeats, a.repeats);
  assert.equal(c.after.successes, a.successes);
  assert.deepEqual(c.after.failedRuns, a.failedRuns, "the failed repeat is kept, not discarded under the pass");
  assert.equal(c.change, "consistency lost");
  assert.equal(c.concealed, true);
  // The saved verdicts are copied as the harness wrote them, not recomputed from the repeats.
  assert.deepEqual(c.before.recorded, [{ verdict: "pass", passAtK: true, passAllK: true, passes: "3/3" }]);
  assert.deepEqual(c.after.recorded, [{ verdict: "pass", passAtK: true, passAllK: false, passes: "2/3" }]);
  assert.equal(c.before.harnessPassed, true);
  assert.equal(c.after.harnessPassed, true);
});

test("AC-12211139018-4: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /^1 scenario\(s\) compared · 1 less consistent \(1 concealed by a passing verdict\) · 0 more consistent$/m);
  assert.match(text, new RegExp(`^ {2}${NAME}: consistency lost \\(CONCEALED: the harness verdict still passes\\)$`, "m"));
  assert.match(text, /^ {4}before 3\/3 clean; harness: verdict pass, passAtK yes, passAllK yes, passes 3\/3$/m);
  assert.match(text, /^ {4}after {2}2\/3 clean, failed repeat 2; harness: verdict pass, passAtK yes, passAllK no, passes 2\/3$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/eval-repeat-delta.mjs ${ARGS.join(" ")}`), "README command matches");
});
