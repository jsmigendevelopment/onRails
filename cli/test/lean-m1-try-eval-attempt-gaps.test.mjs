// #4001 slice 3 (M1), AC-12211139018-3: WHEN four repeats were planned and the file contains one complete pair, one
// successful arm alone and one unsuccessful pair THEN one repeat is absent and each recorded category has one run.
// Runs the real scripts/lean/eval-attempt-gaps.mjs with the README's command on the synthetic example in
// scripts/lean/examples/m1-try-eval-attempt-gaps/ and checks its counts against a tally worked out here from the input
// files, so a wrong report cannot pass on its exit code alone. Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/eval-attempt-gaps.mjs");
const DIR = "scripts/lean/examples/m1-try-eval-attempt-gaps";
const ARGS = [`${DIR}/before.json`, `${DIR}/after.json`];
const NAME = "synthetic-build-trigger";

const load = (f) => JSON.parse(readFileSync(join(REPO, DIR, f), "utf8"));
const before = load("before.json");
const after = load("after.json");

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent tally of one side: ok arms per recorded run, and planned minus recorded for the absent repeats. */
function expected(file) {
  const s = file.runs[0].scenarios[0];
  const ok = s.runs.map((r) => ["with", "without"].filter((a) => r.arms[a]?.status === "ok").length);
  const recorded = s.runs.length;
  return {
    planned: s.repeat,
    recorded,
    complete: ok.filter((n) => n === 2).length,
    singleArm: ok.filter((n) => n === 1).length,
    unsuccessful: ok.filter((n) => n === 0).length,
    absent: s.repeat - recorded,
  };
}

test("the example input is the case: synthetic, 4 planned, after holds one complete, one single arm, one unsuccessful", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.deepEqual(expected(before), { planned: 4, recorded: 4, complete: 4, singleArm: 0, unsuccessful: 0, absent: 0 });
  assert.deepEqual(expected(after), { planned: 4, recorded: 3, complete: 1, singleArm: 1, unsuccessful: 1, absent: 1 });
});

test("AC-12211139018-3: --json reports one absent repeat and one run in each recorded category", () => {
  const r = JSON.parse(run(["--json"]));
  assert.equal(r.scenarios.length, 1);
  const s = r.scenarios[0];
  assert.equal(s.name, NAME);
  for (const [side, file] of [["before", before], ["after", after]]) {
    const { recorded, ...counts } = expected(file);
    for (const [k, v] of Object.entries(counts)) assert.equal(s[side][k], v, `${side}.${k}`);
    assert.equal(s[side].recorded, recorded, `${side}.recorded`);
    assert.equal(s[side].extra, 0, `${side}.extra`);
  }
  // The absent repeat is not scored as a failed pair: exactly one unsuccessful run, the one the file recorded.
  assert.equal(s.after.unsuccessful, 1);
  assert.equal(s.after.absent, 1);
  assert.equal(s.after.complete + s.after.singleArm + s.after.unsuccessful, s.after.recorded);
  // Verdicts are only the file's own: three recorded, none filled in for the absent repeat.
  assert.deepEqual(s.after.verdicts, after.runs[0].scenarios[0].runs.map((x) => x.verdict));
  assert.equal(s.completePairs, 1);
  assert.equal(s.gaps, true);
  assert.deepEqual(r.totals, {
    scenarios: 1, withGaps: 1, completePairs: 1,
    before: { planned: 4, recorded: 4, complete: 4, singleArm: 0, unsuccessful: 0, absent: 0, extra: 0 },
    after: { planned: 4, recorded: 3, complete: 1, singleArm: 1, unsuccessful: 1, absent: 1, extra: 0 },
  });
});

test("AC-12211139018-3: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /after planned 4, complete 1, single arm 1, unsuccessful 1, absent 1; complete pairs 1$/m);
  assert.match(text, /^scenarios 1, with gaps 1, complete pairs 1; /m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/eval-attempt-gaps.mjs ${ARGS.join(" ")}`), "README command matches");
});
