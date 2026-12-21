// #3999 slice 3 (M1), AC-12211139016-3: WHEN three measured changes have 0, 1 and 0 completed fix rounds THEN two of
// the three merged on the first attempt. Runs the real scripts/lean/release-first-pass.mjs with the README's command on
// the synthetic example in scripts/lean/examples/m1-try-release-first-pass/ and checks its counts against a result worked
// out here from the input file, so a wrong report cannot pass on its exit code alone. Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/release-first-pass.mjs");
const DIR = "scripts/lean/examples/m1-try-release-first-pass";
const ARGS = [`${DIR}/input.json`];
const DAY_MS = 24 * 60 * 60 * 1000;

const input = JSON.parse(readFileSync(join(REPO, DIR, "input.json"), "utf8"));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: completed rounds per merged PR on the release day (after), read straight from input.json. */
function afterRounds() {
  const release = Date.parse(input.release);
  const rounds = [];
  for (const repo of input.repositories) {
    const count = (n) => repo.records.filter((r) => r.kind === "fix-round" && r.number === n && r.status === "completed").length;
    for (const m of repo.records.filter((r) => r.kind === "merged")) {
      const at = Date.parse(m.at);
      if (at >= release && at < release + DAY_MS) rounds.push(count(m.number));
    }
  }
  return rounds;
}

test("the example input is the case: synthetic, one repository, three measured changes with 0, 1 and 0 fix rounds", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.equal(input.repositories.length, 1);
  assert.deepEqual(afterRounds(), [0, 1, 0]);
});

test("AC-12211139016-3: --json counts two of three as first passes, not the corrected change", () => {
  const r = JSON.parse(run(["--json"]));
  const rounds = afterRounds();
  const firstPass = rounds.filter((n) => n === 0).length;
  assert.equal(r.after.available, true);
  assert.deepEqual(r.after.repositories, { covered: 1, of: 1 });
  assert.equal(r.after.merges, 3);
  assert.equal(r.after.firstPass, firstPass);
  assert.equal(r.after.firstPass, 2, "the PR with one fix round is not a first pass");
  assert.equal(r.after.firstPassShare, Math.round((2 / 3) * 1000) / 1000);
  assert.notEqual(r.after.firstPassShare, 1, "counting the corrected change would give 3 of 3");
  assert.equal(r.after.fixRounds, 1);
  assert.deepEqual(r.after.unmeasured, { repositories: 0, merges: 0 });
  // Day one is measured but empty: the share is undefined, not zero.
  assert.equal(r.before.available, true);
  assert.equal(r.before.merges, 0);
  assert.equal(r.before.firstPassShare, null);
});

test("AC-12211139016-3: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /^after: first pass 2 of 3 merged PRs \(share 0\.667\), fix rounds 1, fix rounds\/merged PR 0\.333$/m);
  assert.match(text, /^ {2}sample: 3 merged PRs from 1 of 1 repositories covering the day$/m);
  assert.match(text, /^before: first pass 0 of 0 merged PRs \(share undefined \(no merged PRs\)\)/m);
  assert.doesNotMatch(text, /synthetic-repo/, "output holds counts only");
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/release-first-pass.mjs ${ARGS.join(" ")}`), "README command matches");
});
