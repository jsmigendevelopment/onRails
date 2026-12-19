// Tests for scripts/lean/release-fixes.mjs (#2969 slice 2): the fix-round distribution for the same repositories on
// both release days. Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { matchedDays } from "../../scripts/lean/matched-days.mjs";
import { releaseWindows } from "../../scripts/lean/release-days.mjs";
import { releaseFixes } from "../../scripts/lean/release-fixes.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-fixes.mjs", import.meta.url));
const RELEASE = "2026-12-02T00:00:00Z";
const BOTH = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
const FROM_RELEASE = { start: RELEASE, end: "2026-12-04T00:00:00Z" };
const merged = (number, at) => ({ kind: "merged", number, at });
const fix = (number, round) => ({ kind: "fix-round", number, round, status: "completed", at: "2026-12-01T06:00:00Z" });
const ZEROS = { zero: 0, one: 0, two: 0, moreThanTwo: 0 };

// One repository covers both days: a two-round merge the day before, a one-round merge exactly at the cut and a
// zero-round merge after. Another starts reporting at the release and adds three zero-round merges after it.
const EXAMPLE = {
  release: RELEASE,
  repositories: [
    { name: "secret-alpha", observed: BOTH, records: [
      merged(1, "2026-12-01T10:00:00Z"), fix(1, "r1"), fix(1, "r2"),
      merged(2, RELEASE), fix(2, "r1"),
      merged(3, "2026-12-02T05:00:00Z"),
    ] },
    { name: "secret-beta", observed: FROM_RELEASE, records: [
      merged(1, "2026-12-02T06:00:00Z"), merged(2, "2026-12-02T07:00:00Z"), merged(3, "2026-12-02T08:00:00Z"),
    ] },
  ],
};

test("AC-191411-2: zero-round merges from a repository reporting only after release are excluded from the paired distribution", () => {
  const r = releaseFixes(EXAMPLE);
  assert.deepEqual(r.repositories, { paired: 1, of: 2 });
  assert.deepEqual(r.paired.before, { merges: 1, fixRounds: 2, groups: { ...ZEROS, two: 1 } });
  assert.deepEqual(r.paired.after, { merges: 2, fixRounds: 1, groups: { ...ZEROS, zero: 1, one: 1 } });
  assert.deepEqual(r.excluded.after, { merges: 3, fixRounds: 0, groups: { ...ZEROS, zero: 3 } });
  assert.deepEqual(r.excluded.before, { merges: 0, fixRounds: 0, groups: ZEROS });
  assert.deepEqual(r.full.after, { merges: 5, fixRounds: 1, groups: { ...ZEROS, zero: 4, one: 1 } });
});

test("AC-191411-2: paired totals reconcile with the matched report, and full = paired + excluded", () => {
  const r = releaseFixes(EXAMPLE);
  const m = matchedDays(releaseWindows(EXAMPLE)).matched;
  assert.equal(r.reconciles, true);
  assert.equal(m.repositories, r.repositories.paired);
  for (const d of ["before", "after"]) {
    assert.equal(r.paired[d].merges, m[d].merges);
    assert.equal(r.paired[d].fixRounds, m[d].fixRounds);
    assert.equal(r.paired[d].merges + r.excluded[d].merges, r.full[d].merges);
    assert.equal(r.paired[d].fixRounds + r.excluded[d].fixRounds, r.full[d].fixRounds);
  }
});

test("AC-191411-2: a merge exactly at the cut counts on the release day, never the day before", () => {
  const atCut = { release: RELEASE, repositories: [{ name: "x", observed: BOTH, records: [merged(7, RELEASE), fix(7, "r1")] }] };
  const r = releaseFixes(atCut);
  assert.equal(r.paired.before.merges, 0);
  assert.deepEqual(r.paired.after, { merges: 1, fixRounds: 1, groups: { ...ZEROS, one: 1 } });
  // One millisecond earlier it belongs to the day before.
  const justBefore = { ...atCut, repositories: [{ ...atCut.repositories[0], records: [merged(7, "2026-12-01T23:59:59.999Z")] }] };
  assert.equal(releaseFixes(justBefore).paired.before.merges, 1);
});

test("AC-191411-2: an empty period is a measured zero when covered, and missing coverage (not zero) when no repository covers both days", () => {
  const quietBefore = { release: RELEASE, repositories: [{ name: "x", observed: BOTH, records: [merged(1, "2026-12-02T03:00:00Z")] }] };
  const covered = releaseFixes(quietBefore);
  assert.deepEqual(covered.paired.before, { merges: 0, fixRounds: 0, groups: ZEROS });
  assert.equal(covered.reconciles, true);

  for (const repositories of [[], [{ name: "x", observed: FROM_RELEASE, records: [merged(1, "2026-12-02T03:00:00Z")] }],
    // A partial day does not count: observation stops one second before the release day ends.
    [{ name: "x", observed: { start: BOTH.start, end: "2026-12-02T23:59:59Z" }, records: [merged(1, "2026-12-02T03:00:00Z")] }]]) {
    const r = releaseFixes({ release: RELEASE, repositories });
    assert.equal(r.paired, null, "absent evidence must not read as zero merges");
    assert.equal(r.repositories.paired, 0);
    assert.equal(r.reconciles, true);
  }
});

test("AC-191411-2: the CLI prints counts only, flags missing coverage, and exits 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(EXAMPLE));
  put(dir, "none.json", JSON.stringify({ release: RELEASE, repositories: [] }));
  put(dir, "bad.json", "{ not json");
  put(dir, "windows.json", JSON.stringify({ ...EXAMPLE, windows: {} }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "in.json"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, [
    "paired: 1 of 2 repositories cover both release days",
    "  before: merged PRs 1, fix rounds 2; 0 rounds 0, 1 round 0, 2 rounds 1, more than 2 rounds 0",
    "  after: merged PRs 2, fix rounds 1; 0 rounds 1, 1 round 1, 2 rounds 0, more than 2 rounds 0",
    "excluded (reported on one day only or partly observed):",
    "  before: merged PRs 0, fix rounds 0; 0 rounds 0, 1 round 0, 2 rounds 0, more than 2 rounds 0",
    "  after: merged PRs 3, fix rounds 0; 0 rounds 3, 1 round 0, 2 rounds 0, more than 2 rounds 0",
    "full (every supplied repository):",
    "  before: merged PRs 1, fix rounds 2; 0 rounds 0, 1 round 0, 2 rounds 1, more than 2 rounds 0",
    "  after: merged PRs 5, fix rounds 1; 0 rounds 4, 1 round 1, 2 rounds 0, more than 2 rounds 0",
    "totals reconcile with the matched report",
    "",
  ].join("\n"));
  assert.doesNotMatch(ok.stdout, /secret-alpha|secret-beta|in\.json/);
  assert.equal(JSON.parse(run("--json", join(dir, "in.json")).stdout).excluded.after.groups.zero, 3);
  assert.match(run(join(dir, "none.json")).stdout, /missing coverage: no repository covers both days/);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  const win = run(join(dir, "windows.json"));
  assert.equal(win.status, 2);
  assert.match(win.stderr, /windows: not accepted/);
  assert.equal(run().status, 2);
});
