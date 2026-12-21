// #3999 slice 1 (M1), AC-12211139016-1: WHEN two merges fall in the last hour before release and one exactly at release
// THEN the last before bucket holds two and the first after bucket holds one. Runs the real
// scripts/lean/release-hours.mjs with the README's command on the synthetic example in
// scripts/lean/examples/m1-try-release-hours/ and checks its buckets against a result worked out here from the input
// file, so a merge counted on both days cannot pass on its exit code alone. Synthetic data, offline, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/release-hours.mjs");
const DIR = "scripts/lean/examples/m1-try-release-hours";
const ARGS = [`${DIR}/input.json`];
const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;

const input = JSON.parse(readFileSync(join(REPO, DIR, "input.json"), "utf8"));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: merges per half-open UTC hour of each release day, read straight from input.json. */
function expected() {
  const release = Date.parse(input.release);
  const days = { before: Array(24).fill(0), after: Array(24).fill(0) };
  for (const repo of input.repositories) {
    for (const m of repo.records.filter((r) => r.kind === "merged")) {
      const at = Date.parse(m.at);
      if (at >= release - DAY_MS && at < release) days.before[Math.floor((at - (release - DAY_MS)) / HOUR_MS)] += 1;
      else if (at >= release && at < release + DAY_MS) days.after[Math.floor((at - release) / HOUR_MS)] += 1;
    }
  }
  return days;
}

test("the example input is the case: synthetic, one matched repository, two merges before release, one exactly at it", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.match(readme, /\*\*Synthetic\.\*\*/, "the example is labelled synthetic");
  assert.equal(input.repositories.length, 1);
  const merges = input.repositories[0].records.filter((r) => r.kind === "merged");
  assert.equal(merges.filter((m) => m.at === input.release).length, 1, "one merge exactly at release");
  const e = expected();
  assert.equal(e.before[23], 2);
  assert.equal(e.after[0], 1);
  assert.equal(e.before.reduce((a, b) => a + b, 0) + e.after.reduce((a, b) => a + b, 0), merges.length, "each merge on one day");
});

test("AC-12211139016-1: --json puts two merges in the last before bucket and one in the first after bucket", () => {
  const r = JSON.parse(run(["--json"]));
  const e = expected();
  assert.equal(r.available, true);
  assert.deepEqual(r.repositories, { matched: 1, of: 1 });
  assert.deepEqual(r.before.hourly, e.before);
  assert.deepEqual(r.after.hourly, e.after);
  assert.equal(r.before.hourly[23], 2, "last hour before release holds two");
  assert.equal(r.after.hourly[0], 1, "first hour after release holds one");
  // The merge at the release instant is counted once, on day two only.
  assert.equal(r.before.merges, 2);
  assert.equal(r.after.merges, 1);
  assert.equal(r.before.reconciled, true);
  assert.equal(r.after.reconciled, true);
  assert.deepEqual(r.changes.map((h) => [h.hour, h.difference]), [[23, -2], [0, 1]]);
  assert.equal(r.unmeasured.repositories, 0);
});

test("AC-12211139016-1: the text report matches the worked answer and expected.md", () => {
  const text = run();
  assert.match(text, /^matched sample: 1 of 1 repositories cover both days$/m);
  assert.match(text, /^before \(.*\): merges 2, reconciled to matched-days$/m);
  assert.match(text, /^after \(.*\): merges 1, reconciled to matched-days$/m);
  assert.match(text, /^ {2}\+23h: 2 -> 0 \(-2\)$/m);
  assert.match(text, /^ {2}\+00h: 0 -> 1 \(\+1\)$/m);
  assert.match(text, /^change by hour: \+23h -2, \+00h \+1$/m);
  assert.doesNotMatch(text, /synthetic-repo/, "output holds counts only");
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/release-hours.mjs ${ARGS.join(" ")}`), "README command matches");
});
