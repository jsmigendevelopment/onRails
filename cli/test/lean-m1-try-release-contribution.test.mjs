// #3999 slice 2 (M1), AC-12211139016-2: WHEN two projects observed across both days contribute 3 and 1 merges in a day
// THEN the largest share is 3/4 even with a third project observed for only one day. Runs the real
// scripts/lean/release-contribution.mjs with the README's command on the synthetic example in
// scripts/lean/examples/m1-try-release-contribution/ and checks its values against a result worked out here from the
// input file, so a wrong report cannot pass on its exit code alone. Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/release-contribution.mjs");
const DIR = "scripts/lean/examples/m1-try-release-contribution";
const ARGS = [`${DIR}/input.json`];
const DAY_MS = 24 * 60 * 60 * 1000;

const input = JSON.parse(readFileSync(join(REPO, DIR, "input.json"), "utf8"));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result, read straight from input.json: per-day merges of the projects observed on both days. */
function expected() {
  const release = Date.parse(input.release);
  const window = { before: [release - DAY_MS, release], after: [release, release + DAY_MS] };
  const both = (r) => Date.parse(r.observed.start) <= release - DAY_MS && Date.parse(r.observed.end) >= release + DAY_MS;
  const count = (r, [lo, hi]) => r.records.filter((x) => x.kind === "merged" && Date.parse(x.at) >= lo && Date.parse(x.at) < hi).length;
  const out = {};
  for (const [d, w] of Object.entries(window)) {
    const matched = input.repositories.filter(both).map((r) => count(r, w));
    const all = input.repositories.reduce((a, r) => a + count(r, w), 0);
    const merges = matched.reduce((a, n) => a + n, 0);
    out[d] = { matched, merges, largest: Math.max(...matched), outsideMatch: all - merges };
  }
  return out;
}

test("the example input is the case: synthetic, two projects on both days with 3 and 1 merges, a third on day one only", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.equal(input.repositories.length, 3);
  const e = expected();
  assert.deepEqual(e.before.matched, [3, 1]);
  assert.ok(e.before.outsideMatch > 0, "the third project adds unmatched work on the same day");
});

test("AC-12211139016-2: --json gives the busiest matched project 3 of 4 merges, with unmatched work outside the share", () => {
  const r = JSON.parse(run(["--json"]));
  const e = expected();
  assert.deepEqual(r.repositories, { matched: 2, of: 3 });
  assert.equal(r.before.merges, e.before.merges);
  assert.equal(r.before.merges, 4, "the denominator is the matched merges only");
  assert.equal(r.before.largest.merges, e.before.largest);
  assert.equal(r.before.largest.sharePercent, (3 / 4) * 100);
  assert.equal(r.before.outsideMatch, e.before.outsideMatch);
  assert.equal(r.before.outsideMatch, 4);
  assert.notEqual(r.before.largest.sharePercent, (3 / 8) * 100, "unmatched work mixed into the denominator");
  assert.equal(r.after.merges, e.after.merges);
  assert.equal(r.after.largest.sharePercent, 50);
  assert.equal(r.after.outsideMatch, 0);
  assert.equal(r.before.reconciles && r.after.reconciles, true);
  assert.deepEqual(r.measured, { days: 2, of: 2 });
});

test("AC-12211139016-2: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /^matched: 2 of 3 repositories cover both release days$/m);
  assert.match(text, /^ {2}before: matched merges 4, merges\/hour 0\.167, busiest repository 3 merges \(75% of matched\); merges outside the match 4$/m);
  assert.match(text, /^ {2}after: matched merges 2, merges\/hour 0\.083, busiest repository 1 merges \(50% of matched\); merges outside the match 0$/m);
  assert.match(text, /^per-repository counts reconcile with the matched report$/m);
  assert.doesNotMatch(text, /synthetic-/, "output names no project");
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/release-contribution.mjs ${ARGS.join(" ")}`), "README command matches");
});
