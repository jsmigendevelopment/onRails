// Tests for scripts/lean/fix-round-distribution.mjs (#2670): merged PRs grouped by completed fix rounds. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compareWindows } from "../../scripts/lean/compare-windows.mjs";
import { fixRoundDistribution } from "../../scripts/lean/fix-round-distribution.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/fix-round-distribution.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const OBSERVED = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
const merged = (number, at = "2026-12-01T10:00:00Z") => ({ kind: "merged", number, at });
const fix = (number, round, extra = {}) => ({ kind: "fix-round", number, round, status: "completed", at: "2026-12-01T06:00:00Z", ...extra });
const input = (records) => ({ windows: WINDOWS, repositories: [{ name: "secret-repo-name", observed: OBSERVED, records }] });

// Four merged PRs with zero, one, two and three completed rounds, plus a replayed round on the zero-round PR.
const FOUR = input([
  merged(1), fix(1, "r1", { replayed: true }),
  merged(2), fix(2, "r1"),
  merged(3), fix(3, "r1"), fix(3, "r2"),
  merged(4), fix(4, "r1"), fix(4, "r2"), fix(4, "r3"),
]);

test("AC-2670-1: zero, one, two and three rounds plus a replayed round land one PR per group, six rounds as in the day report", () => {
  const r = fixRoundDistribution(FOUR);
  assert.deepEqual(r.before, { merges: 4, fixRounds: 6, groups: { zero: 1, one: 1, two: 1, moreThanTwo: 1 } });
  assert.deepEqual(r.after, { merges: 0, fixRounds: 0, groups: { zero: 0, one: 0, two: 0, moreThanTwo: 0 } });
  const day = compareWindows(FOUR).before;
  assert.equal(r.before.fixRounds, day.fixRounds);
  assert.equal(r.before.merges, day.merges);
  // A global average (1.5 rounds per PR) would put everything in one group; the groups must not collapse.
  assert.equal(day.fixRoundsPerMergedPr, 1.5);
  assert.notDeepEqual(r.before.groups, { zero: 0, one: 0, two: 4, moreThanTwo: 0 });
});

test("AC-2670-1: the CLI prints the exact counts per group and the total, without names, and exits 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(FOUR));
  put(dir, "bad.json", "{ not json");
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "in.json"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, [
    "before: merged PRs 4, fix rounds 6; 0 rounds 1, 1 round 1, 2 rounds 1, more than 2 rounds 1",
    "after: merged PRs 0, fix rounds 0; 0 rounds 0, 1 round 0, 2 rounds 0, more than 2 rounds 0",
    "",
  ].join("\n"));
  assert.doesNotMatch(ok.stdout, /secret-repo-name|in\.json/);
  assert.equal(JSON.parse(run("--json", join(dir, "in.json")).stdout).before.groups.moreThanTwo, 1);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  assert.equal(run().status, 2);
});
