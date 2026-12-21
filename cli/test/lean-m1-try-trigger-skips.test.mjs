// #4001 slice 1 (M1), AC-12211139018-1: WHEN one completed case selects the expected skill, one completed case selects
// none and one times out THEN two cases are measured with one missed choice and one unavailable case outside that pair.
// Runs the real scripts/lean/trigger-skips.mjs with the README's command on the synthetic example in
// scripts/lean/examples/m1-try-trigger-skips/ and checks its counts against a result worked out here from the input
// file, so a wrong report cannot pass on its exit code alone. Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-skips.mjs");
const DIR = "scripts/lean/examples/m1-try-trigger-skips";
const ARGS = [`${DIR}/input.json`];

const input = JSON.parse(readFileSync(join(REPO, DIR, "input.json"), "utf8"));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result, read straight from input.json: only completed runs are scored. */
function expected() {
  const completed = input.filter((c) => c.outcome === "completed");
  return {
    measured: completed.length,
    matching: completed.filter((c) => c.chosen === c.expected).length,
    missed: completed.filter((c) => c.chosen === null).length,
    unavailable: input.length - completed.length,
  };
}

test("the example input is the case: synthetic, one match, one explicit skip, one timeout", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.equal(input.length, 3);
  assert.deepEqual(input.map((c) => c.outcome).sort(), ["completed", "completed", "timeout"]);
  assert.deepEqual(expected(), { measured: 2, matching: 1, missed: 1, unavailable: 1 });
});

test("AC-12211139018-1: --json measures two cases, one missed, and keeps the timeout unavailable", () => {
  const r = JSON.parse(run(["--json"]));
  const e = expected();
  assert.equal(r.measured, e.measured);
  assert.equal(r.matching, e.matching);
  assert.equal(r.missed, e.missed);
  assert.equal(r.unavailable, e.unavailable);
  // The timeout is a run that did not complete, not missing evidence and not a missed selection.
  assert.equal(r.notCompleted, 1);
  assert.equal(r.missingEvidence, 0);
  assert.equal(r.elsewhere, 0);
  assert.equal(r.unknown, 0);
  assert.equal(r.matching + r.missed + r.elsewhere + r.unknown, r.measured, "the measured pair reconciles");
  assert.equal(r.measured + r.unavailable, input.length, "every case is counted once");
});

test("AC-12211139018-1: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /^Trigger skips from 2 completed cases \(1 unavailable, not scored\)\.$/m);
  assert.match(text, /^Matching: 1 of 2$/m);
  assert.match(text, /^Missed \(completed, no skill chosen\): 1 of 2$/m);
  assert.match(text, /^Unavailable: 1 \(1 run not completed, 0 missing evidence\)$/m);
  assert.doesNotMatch(text, /case-\d/, "output holds counts only");
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/trigger-skips.mjs ${ARGS.join(" ")}`), "README command matches");
});
