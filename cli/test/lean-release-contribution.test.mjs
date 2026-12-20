// Tests for scripts/lean/release-contribution.mjs (#3059 slice 2): the busiest matched repository's share of each
// release day. Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { matchedDays } from "../../scripts/lean/matched-days.mjs";
import { releaseWindows } from "../../scripts/lean/release-days.mjs";
import { releaseContribution } from "../../scripts/lean/release-contribution.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-contribution.mjs", import.meta.url));
const RELEASE = "2026-12-02T00:00:00Z";
const RELEASE_MS = Date.parse(RELEASE);
const BOTH = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
const FROM_RELEASE = { start: RELEASE, end: "2026-12-04T00:00:00Z" };
const at = (minutes) => new Date(RELEASE_MS + minutes * 60000).toISOString();
/** n merges numbered from `first`, one every `step` minutes from `offset` minutes after the release (negative: before). */
const merges = (n, offset, step = 60, first = 1) =>
  Array.from({ length: n }, (_, i) => ({ kind: "merged", number: first + i, at: at(offset + i * step) }));

// The release day: two matched repositories merge 18 and 6 of 24 matched PRs. A third reports only from the release
// and adds 12 more. The day before: the two matched repositories merge 3 and 1.
const EXAMPLE = {
  release: RELEASE,
  repositories: [
    { name: "secret-alpha", observed: BOTH, records: [...merges(3, -600), ...merges(18, 0, 60, 100)] },
    { name: "secret-beta", observed: BOTH, records: [...merges(1, -300), ...merges(6, 30, 60, 100)] },
    { name: "secret-gamma", observed: FROM_RELEASE, records: merges(12, 10) },
  ],
};

test("AC-1913092-1: the busiest matched repository is 75 percent of the release day, at one matched merge per hour", () => {
  const r = releaseContribution(EXAMPLE);
  assert.deepEqual(r.repositories, { matched: 2, of: 3 });
  assert.deepEqual(r.after, {
    available: true,
    merges: 24,
    mergesPerHour: 1,
    largest: { merges: 18, sharePercent: 75 },
    outsideMatch: 12,
    reconciles: true,
  });
  assert.deepEqual(r.before, {
    available: true,
    merges: 4,
    mergesPerHour: 0.167,
    largest: { merges: 3, sharePercent: 75 },
    outsideMatch: 0,
    reconciles: true,
  });
  assert.deepEqual(r.measured, { days: 2, of: 2 });
});

test("AC-1913092-1: matched counts agree with matched-days.mjs on the full and on each single-repository input", () => {
  const days = releaseWindows(EXAMPLE);
  const { full, matched } = matchedDays(days);
  const r = releaseContribution(EXAMPLE);
  assert.equal(r.after.merges, matched.after.merges);
  assert.equal(r.after.mergesPerHour, matched.after.mergesPerHour);
  assert.equal(r.after.merges + r.after.outsideMatch, full.after.merges);
  const single = (i) => matchedDays({ ...days, repositories: [days.repositories[i]] }).matched;
  assert.equal(single(0).after.merges, 18);
  assert.equal(single(1).after.merges, 6);
  assert.equal(single(2).repositories, 0, "the partial repository is never matched on its own");
});

test("AC-1913092-2: with no repository covering both days the share is unavailable, not zero, and out of the measured days", () => {
  for (const repositories of [
    [],
    [EXAMPLE.repositories[2]],
    // Missing input: the busiest repository's observation stops one second before the release day ends.
    [{ ...EXAMPLE.repositories[0], observed: { start: BOTH.start, end: "2026-12-02T23:59:59Z" } }],
    // Missing input: no observed span at all.
    [{ name: "x", records: merges(5, 0) }],
  ]) {
    const r = releaseContribution({ release: RELEASE, repositories });
    assert.equal(r.repositories.matched, 0);
    for (const d of ["before", "after"]) {
      assert.equal(r[d].available, false);
      assert.equal(r[d].largest, undefined, "absent evidence must not be credited with a share");
      assert.equal(r[d].mergesPerHour, undefined);
    }
    assert.deepEqual(r.measured, { days: 0, of: 2 });
  }
});

test("AC-1913092-2: a covered day with no matched merges is unavailable and leaves the measured denominator", () => {
  const quietBefore = { release: RELEASE, repositories: [EXAMPLE.repositories[0], EXAMPLE.repositories[1]].map((repo) => ({
    ...repo, records: repo.records.filter((rec) => Date.parse(rec.at) >= RELEASE_MS),
  })) };
  const r = releaseContribution(quietBefore);
  assert.deepEqual(r.before, { available: false, reason: "no matched merges on this day", merges: 0, outsideMatch: 0, reconciles: true });
  assert.equal(r.after.largest.sharePercent, 75);
  assert.deepEqual(r.measured, { days: 1, of: 2 });
});

test("AC-1913092-1: the CLI prints counts and shares without repository names, and exits 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(EXAMPLE));
  put(dir, "none.json", JSON.stringify({ release: RELEASE, repositories: [] }));
  put(dir, "bad.json", "{ not json");
  put(dir, "windows.json", JSON.stringify({ ...EXAMPLE, windows: {} }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "in.json"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, [
    "matched: 2 of 3 repositories cover both release days",
    "  before: matched merges 4, merges/hour 0.167, busiest repository 3 merges (75% of matched); merges outside the match 0",
    "  after: matched merges 24, merges/hour 1, busiest repository 18 merges (75% of matched); merges outside the match 12",
    "measured days: 2 of 2",
    "per-repository counts reconcile with the matched report",
    "",
  ].join("\n"));
  assert.doesNotMatch(ok.stdout, /secret-|in\.json/);
  const json = run("--json", join(dir, "in.json"));
  assert.equal(json.status, 0);
  assert.doesNotMatch(json.stdout, /secret-/);
  assert.equal(JSON.parse(json.stdout).after.largest.sharePercent, 75);
  const none = run(join(dir, "none.json"));
  assert.equal(none.status, 0);
  assert.match(none.stdout, /after: unavailable \(no repository covers both days\)/);
  assert.match(none.stdout, /measured days: 0 of 2/);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  const win = run(join(dir, "windows.json"));
  assert.equal(win.status, 2);
  assert.match(win.stderr, /windows: not accepted/);
  assert.equal(run().status, 2);
});
