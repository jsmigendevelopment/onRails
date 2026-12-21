// #3999 slice 4 (M1), AC-12211139016-4: WHEN two matched PRs take zero and two rounds on day one and one each on day
// two THEN both days have two rounds but only day one has a two-round PR. Runs the real scripts/lean/release-fixes.mjs
// with the README's command on the synthetic example in scripts/lean/examples/m1-try-release-fixes/ and checks its
// counts against a result worked out here from the input file, so a wrong report cannot pass on its exit code alone.
// Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/release-fixes.mjs");
const DIR = "scripts/lean/examples/m1-try-release-fixes";
const ARGS = [`${DIR}/input.json`];
const DAY_MS = 24 * 60 * 60 * 1000;

const input = JSON.parse(readFileSync(join(REPO, DIR, "input.json"), "utf8"));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: completed rounds per merged PR, split by release day, read straight from input.json. */
function expected() {
  const release = Date.parse(input.release);
  const days = { before: [], after: [] };
  for (const repo of input.repositories) {
    const rounds = (n) => repo.records.filter((r) => r.kind === "fix-round" && r.number === n && r.status === "completed").length;
    for (const m of repo.records.filter((r) => r.kind === "merged")) {
      const at = Date.parse(m.at);
      if (at >= release - DAY_MS && at < release) days.before.push(rounds(m.number));
      else if (at >= release && at < release + DAY_MS) days.after.push(rounds(m.number));
    }
  }
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const groups = (xs) => ({
    zero: xs.filter((x) => x === 0).length,
    one: xs.filter((x) => x === 1).length,
    two: xs.filter((x) => x === 2).length,
    moreThanTwo: xs.filter((x) => x > 2).length,
  });
  return Object.fromEntries(Object.entries(days).map(([d, xs]) => [d, { merges: xs.length, fixRounds: sum(xs), groups: groups(xs) }]));
}

test("the example input is the case: synthetic, one matched repository, rounds 0 and 2 on day one, 1 and 1 on day two", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.equal(input.repositories.length, 1);
  const e = expected();
  assert.deepEqual(e.before, { merges: 2, fixRounds: 2, groups: { zero: 1, one: 0, two: 1, moreThanTwo: 0 } });
  assert.deepEqual(e.after, { merges: 2, fixRounds: 2, groups: { zero: 0, one: 2, two: 0, moreThanTwo: 0 } });
});

test("AC-12211139016-4: --json gives both days two rounds and one per PR, but only day one a two-round PR", () => {
  const r = JSON.parse(run(["--json"]));
  const e = expected();
  assert.deepEqual(r.repositories, { paired: 1, of: 1 });
  assert.deepEqual(r.paired.before, e.before);
  assert.deepEqual(r.paired.after, e.after);
  // The mean is the same on both days, so it cannot tell them apart.
  assert.equal(r.paired.before.fixRounds / r.paired.before.merges, 1);
  assert.equal(r.paired.after.fixRounds / r.paired.after.merges, 1);
  // The repeated correction shows in the groups, not the mean.
  assert.equal(r.paired.before.groups.two, 1);
  assert.equal(r.paired.after.groups.two, 0);
  assert.deepEqual(r.full, r.paired, "nothing is excluded: the only repository covers both days");
  assert.equal(r.reconciles, true);
});

test("AC-12211139016-4: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /^paired: 1 of 1 repositories cover both release days$/m);
  assert.match(text, /^ {2}before: merged PRs 2, fix rounds 2; 0 rounds 1, 1 round 0, 2 rounds 1, more than 2 rounds 0$/m);
  assert.match(text, /^ {2}after: merged PRs 2, fix rounds 2; 0 rounds 0, 1 round 2, 2 rounds 0, more than 2 rounds 0$/m);
  assert.match(text, /^totals reconcile with the matched report$/m);
  assert.doesNotMatch(text, /synthetic-repo/, "output holds counts only");
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/release-fixes.mjs ${ARGS.join(" ")}`), "README command matches");
});
