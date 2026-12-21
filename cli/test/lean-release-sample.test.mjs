// Tests for scripts/lean/release-sample.mjs (#2969 slice 4): how many merged PRs the paired release-day result leaves
// out. Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { matchedDays } from "../../scripts/lean/matched-days.mjs";
import { releaseDays, releaseWindows } from "../../scripts/lean/release-days.mjs";
import { releaseSample } from "../../scripts/lean/release-sample.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-sample.mjs", import.meta.url));
const RELEASE = "2026-12-02T00:00:00Z";
const BOTH = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
const FROM_RELEASE = { start: RELEASE, end: "2026-12-04T00:00:00Z" };
const merged = (number, at, extra = {}) => ({ kind: "merged", number, at, ...extra });
const fix = (number, round, status = "completed") => ({ kind: "fix-round", number, round, status, at: "2026-12-01T06:00:00Z" });

// One repository covers both days: a merge the day before with two completed rounds, and a merge exactly at the cut.
// Another starts reporting at the release: three merges after it, one recorded twice (a later repeat of #1), plus a
// replayed merge and a fix round that never completed, which the original rules count for nothing.
const EXAMPLE = {
  release: RELEASE,
  repositories: [
    { name: "secret-alpha", observed: BOTH, records: [
      merged(1, "2026-12-01T10:00:00Z"), fix(1, "r1"), fix(1, "r2"),
      merged(2, RELEASE),
    ] },
    { name: "secret-beta", observed: FROM_RELEASE, records: [
      merged(1, "2026-12-02T06:00:00Z"), fix(1, "r1"), fix(1, "r1"), fix(1, "r2", "started"),
      merged(1, "2026-12-02T09:00:00Z"),
      merged(2, "2026-12-02T07:00:00Z"), merged(3, "2026-12-02T08:00:00Z"),
      merged(4, "2026-12-02T10:00:00Z", { replayed: true }),
    ] },
  ],
};

test("AC-191411-4: an unmatched project's three merges, one recorded twice, show as three omitted merges on the affected day", () => {
  const r = releaseSample(EXAMPLE);
  assert.deepEqual(r.repositories, { paired: 1, of: 2 });
  assert.deepEqual(r.omitted.after, { merges: 3, fixRounds: 1 });
  assert.deepEqual(r.omitted.before, { merges: 0, fixRounds: 0 });
  assert.deepEqual(r.paired, { before: { merges: 1, fixRounds: 2 }, after: { merges: 1, fixRounds: 0 } });
  assert.equal(r.full.after.merges, 4);
  assert.equal(r.full.after.fixRounds, 1);
});

test("AC-191411-4: full counts match release-days.mjs, paired counts match matched-days.mjs, and full = paired + omitted", () => {
  const r = releaseSample(EXAMPLE);
  const full = releaseDays(EXAMPLE);
  const m = matchedDays(releaseWindows(EXAMPLE)).matched;
  for (const d of ["before", "after"]) {
    assert.equal(r.full[d].merges, full[d].merges);
    assert.equal(r.full[d].fixRounds, full[d].fixRounds);
    assert.equal(r.paired[d].merges, m[d].merges);
    assert.equal(r.paired[d].fixRounds, m[d].fixRounds);
    assert.equal(r.paired[d].merges + r.omitted[d].merges, r.full[d].merges);
  }
  assert.deepEqual(r.full.after.coverage, { repositories: 2, missing: 0, complete: true });
  assert.deepEqual(r.full.before.coverage, { repositories: 2, missing: 1, complete: false });
});

test("AC-191411-4: a merge exactly at the cut counts on the release day, never the day before", () => {
  const atCut = { release: RELEASE, repositories: [{ name: "x", observed: FROM_RELEASE, records: [merged(7, RELEASE)] }] };
  const r = releaseSample(atCut);
  assert.deepEqual(r.omitted, { before: { merges: 0, fixRounds: 0 }, after: { merges: 1, fixRounds: 0 } });
  const justBefore = { release: RELEASE, repositories: [{ name: "x", observed: BOTH, records: [merged(7, "2026-12-01T23:59:59.999Z")] }] };
  const b = releaseSample(justBefore);
  assert.equal(b.paired.before.merges, 1);
  assert.equal(b.paired.after.merges, 0);
  assert.equal(b.omitted.before.merges, 0);
});

test("AC-191411-4: an empty period is a measured zero when covered, and a missing paired result (not zero) when no repository covers both days", () => {
  const quiet = releaseSample({ release: RELEASE, repositories: [{ name: "x", observed: BOTH, records: [merged(1, "2026-12-02T03:00:00Z")] }] });
  assert.deepEqual(quiet.paired.before, { merges: 0, fixRounds: 0 });
  assert.deepEqual(quiet.omitted.before, { merges: 0, fixRounds: 0 });

  const none = releaseSample({ release: RELEASE, repositories: [] });
  assert.equal(none.paired, null, "absent evidence must not read as zero merges");
  assert.equal(none.full.before.coverage.complete, false);

  // A partial day does not count: observation stops one second before the release day ends.
  const partial = releaseSample({ release: RELEASE, repositories: [
    { name: "x", observed: { start: BOTH.start, end: "2026-12-02T23:59:59Z" }, records: [merged(1, "2026-12-02T03:00:00Z")] }] });
  assert.equal(partial.paired, null);
  assert.deepEqual(partial.omitted.after, { merges: 1, fixRounds: 0 });
});

test("AC-191411-4: the CLI prints counts only, flags a missing paired result, and exits 2 on bad input", () => {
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
    "before: full merged PRs 1 (coverage missing for 1 of 2 repositories), paired 1, omitted 0",
    "  fix rounds: full 2, paired 2, omitted 0",
    "after: full merged PRs 4 (coverage complete), paired 1, omitted 3",
    "  fix rounds: full 1, paired 0, omitted 1",
    "",
  ].join("\n"));
  assert.doesNotMatch(ok.stdout, /secret-alpha|secret-beta|in\.json/);
  assert.equal(JSON.parse(run("--json", join(dir, "in.json")).stdout).omitted.after.merges, 3);
  const none = run(join(dir, "none.json"));
  assert.match(none.stdout, /paired missing, omitted 0/);
  assert.match(none.stdout, /missing coverage: no repository covers both days/);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  const win = run(join(dir, "windows.json"));
  assert.equal(win.status, 2);
  assert.match(win.stderr, /windows: not accepted/);
  assert.equal(run().status, 2);
});
