// Tests for scripts/lean/release-first-pass.mjs (#3059 slice 3): how much work merged without a fix round on each
// release day. Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { releaseFirstPass } from "../../scripts/lean/release-first-pass.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-first-pass.mjs", import.meta.url));
const RELEASE = "2026-12-02T00:00:00Z";
const BOTH = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
const FROM_RELEASE = { start: RELEASE, end: "2026-12-04T00:00:00Z" };
const merged = (number, at) => ({ kind: "merged", number, at });
const fix = (number, round, status = "completed") => ({ kind: "fix-round", number, round, status, at: "2026-12-01T06:00:00Z" });
const fixes = (number, n) => Array.from({ length: n }, (_, i) => fix(number, `r${i + 1}`));

// One fully covered project. The day before: two merges, with zero and two completed fixes. The release day: four
// merges with zero, zero, one and three completed fixes; the first lands exactly at the release, so it counts after.
const COVERED = { name: "secret-alpha", observed: BOTH, records: [
  merged(1, "2026-12-01T10:00:00Z"),
  merged(2, "2026-12-01T23:59:59.999Z"), ...fixes(2, 2),
  merged(3, RELEASE),
  merged(4, "2026-12-02T05:00:00Z"), fix(4, "r1", "started"),
  merged(5, "2026-12-02T06:00:00Z"), ...fixes(5, 1),
  merged(6, "2026-12-02T07:00:00Z"), ...fixes(6, 3),
] };
const EXAMPLE = { release: RELEASE, repositories: [COVERED] };

// Reports only from the release on: its day before is unobserved, and its two first-pass merges after the release
// (one more before it, outside its observed span) must not enter the measured denominator.
const PARTIAL = { name: "secret-beta", observed: FROM_RELEASE, records: [
  merged(1, "2026-12-01T12:00:00Z"), merged(2, "2026-12-02T08:00:00Z"), merged(3, "2026-12-02T09:00:00Z"),
] };

test("AC-1913093-1: four merges with zero, zero, one and three completed fixes give a first-pass share of 2 of 4 and one fix per merged PR", () => {
  const r = releaseFirstPass(EXAMPLE);
  assert.deepEqual(r.after, {
    available: true,
    repositories: { covered: 1, of: 1 },
    merges: 4,
    firstPass: 2,
    fixRounds: 4,
    firstPassShare: 0.5,
    fixRoundsPerMergedPr: 1,
    unmeasured: { repositories: 0, merges: 0 },
  });
  assert.deepEqual(r.before, {
    available: true,
    repositories: { covered: 1, of: 1 },
    merges: 2,
    firstPass: 1,
    fixRounds: 2,
    firstPassShare: 0.5,
    fixRoundsPerMergedPr: 1,
    unmeasured: { repositories: 0, merges: 0 },
  });
});

test("AC-1913093-1: the CLI shows both days with their sample sizes, counts only, and exit 0", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(EXAMPLE));
  const ok = spawnSync(process.execPath, [SCRIPT, join(dir, "in.json")], { encoding: "utf8", env: safeEnv() });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, [
    "before: first pass 1 of 2 merged PRs (share 0.5), fix rounds 2, fix rounds/merged PR 1",
    "  sample: 2 merged PRs from 1 of 1 repositories covering the day",
    "after: first pass 2 of 4 merged PRs (share 0.5), fix rounds 4, fix rounds/merged PR 1",
    "  sample: 4 merged PRs from 1 of 1 repositories covering the day",
    "",
  ].join("\n"));
  assert.doesNotMatch(ok.stdout, /secret-alpha|in\.json/);
  assert.equal(JSON.parse(spawnSync(process.execPath, [SCRIPT, "--json", join(dir, "in.json")], { encoding: "utf8", env: safeEnv() }).stdout).after.firstPass, 2);
});

test("AC-1913093-2: a repository missing coverage for a day stays out of that day's denominator and is counted as unmeasured", () => {
  const r = releaseFirstPass({ release: RELEASE, repositories: [COVERED, PARTIAL] });
  // After: PARTIAL covers the release day, so its two first-pass merges are measured.
  assert.deepEqual(r.after, {
    available: true, repositories: { covered: 2, of: 2 }, merges: 6, firstPass: 4, fixRounds: 4,
    firstPassShare: 0.667, fixRoundsPerMergedPr: 0.667, unmeasured: { repositories: 0, merges: 0 },
  });
  // Before: PARTIAL's merge on an unobserved day is not credited as a first pass.
  assert.deepEqual(r.before, {
    available: true, repositories: { covered: 1, of: 2 }, merges: 2, firstPass: 1, fixRounds: 2,
    firstPassShare: 0.5, fixRoundsPerMergedPr: 1, unmeasured: { repositories: 1, merges: 1 },
  });
});

test("AC-1913093-2: with no repository covering a day the result is unavailable, never a measured zero", () => {
  for (const repositories of [[], [{ ...COVERED, observed: undefined }],
    // A partial day does not count: observation stops one second before the release day ends.
    [{ ...COVERED, observed: { start: BOTH.start, end: "2026-12-02T23:59:59Z" } }]]) {
    const after = releaseFirstPass({ release: RELEASE, repositories }).after;
    assert.equal(after.available, false, "absent evidence must not read as a measured day");
    assert.equal(after.repositories.covered, 0);
    for (const k of ["merges", "firstPass", "fixRounds", "firstPassShare", "fixRoundsPerMergedPr"]) assert.equal(after[k], null, k);
    assert.equal(after.unmeasured.merges, repositories.length === 0 ? 0 : 4);
  }
  const partial = releaseFirstPass({ release: RELEASE, repositories: [PARTIAL] });
  assert.deepEqual(partial.before, {
    available: false, repositories: { covered: 0, of: 1 }, merges: null, firstPass: null, fixRounds: null,
    firstPassShare: null, fixRoundsPerMergedPr: null, unmeasured: { repositories: 1, merges: 1 },
  });
  assert.equal(partial.after.available, true);
  assert.equal(partial.after.firstPass, 2);
});

test("AC-1913093-2: a covered day with no merges is measured, with an undefined share rather than a pass", () => {
  const quiet = { release: RELEASE, repositories: [{ name: "x", observed: BOTH, records: [merged(1, "2026-12-02T03:00:00Z")] }] };
  const r = releaseFirstPass(quiet);
  assert.equal(r.before.available, true);
  assert.equal(r.before.merges, 0);
  assert.equal(r.before.firstPass, 0);
  assert.equal(r.before.firstPassShare, null);
  assert.equal(r.before.fixRoundsPerMergedPr, null);
});

test("AC-1913093-2: the CLI flags the unavailable day and missing evidence, and exits 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "partial.json", JSON.stringify({ release: RELEASE, repositories: [COVERED, PARTIAL] }));
  put(dir, "none.json", JSON.stringify({ release: RELEASE, repositories: [PARTIAL] }));
  put(dir, "bad.json", "{ not json");
  put(dir, "windows.json", JSON.stringify({ ...EXAMPLE, windows: {} }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const partial = run(join(dir, "partial.json"));
  assert.equal(partial.status, 0, partial.stderr);
  assert.match(partial.stdout, /before: first pass 1 of 2 merged PRs/);
  assert.match(partial.stdout, /  sample: 2 merged PRs from 1 of 2 repositories covering the day\n  missing evidence: 1 merged PRs from 1 repositories not observed for the whole day, not counted\n/);
  const none = run(join(dir, "none.json"));
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /^before: unavailable \(no repository covers this day\)\n/);
  assert.doesNotMatch(none.stdout, /secret-beta/);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  const win = run(join(dir, "windows.json"));
  assert.equal(win.status, 2);
  assert.match(win.stderr, /windows: not accepted/);
  assert.equal(run().status, 2);
});
