// Tests for scripts/lean/release-hours.mjs (#3059 slice 1): which hours account for a change in merge rate across the
// two release days. Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { matchedDays } from "../../scripts/lean/matched-days.mjs";
import { releaseWindows } from "../../scripts/lean/release-days.mjs";
import { releaseHours } from "../../scripts/lean/release-hours.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-hours.mjs", import.meta.url));
const RELEASE = "2026-12-02T00:00:00Z";
const BOTH = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
const FROM_RELEASE = { start: RELEASE, end: "2026-12-04T00:00:00Z" };
const merged = (number, at) => ({ kind: "merged", number, at });
const zeros = () => Array(24).fill(0);

// The matched sample: one repository observed over both days. A merge exactly at the release and another exactly one
// hour later. The day before has one merge at 23:59:59.999, its last instant, and one at 10:00.
const COVERED = { name: "secret-alpha", observed: BOTH, records: [
  merged(1, "2026-12-01T10:00:00Z"),
  merged(2, "2026-12-01T23:59:59.999Z"),
  merged(3, RELEASE),
  merged(4, "2026-12-02T01:00:00Z"),
] };
const EXAMPLE = { release: RELEASE, repositories: [COVERED] };

// Reports only from the release on, so it is outside the matched sample: its merges are missing evidence.
const PARTIAL = { name: "secret-beta", observed: FROM_RELEASE, records: [
  merged(1, "2026-12-01T12:00:00Z"), merged(2, "2026-12-02T00:30:00Z"), merged(3, "2026-12-02T08:00:00Z"),
] };

test("AC-1913091-1: a merge at the release and one exactly an hour later count one in each of the first two after hours", () => {
  const r = releaseHours(EXAMPLE);
  assert.equal(r.available, true);
  assert.deepEqual(r.repositories, { matched: 1, of: 1 });
  const after = zeros();
  after[0] = 1;
  after[1] = 1;
  const before = zeros();
  before[10] = 1;
  before[23] = 1;
  assert.deepEqual(r.after, {
    start: "2026-12-02T00:00:00.000Z", end: "2026-12-03T00:00:00.000Z", merges: 2, hourly: after, reconciled: true, unmeasured: { merges: 0 },
  });
  assert.deepEqual(r.before, {
    start: "2026-12-01T00:00:00.000Z", end: "2026-12-02T00:00:00.000Z", merges: 2, hourly: before, reconciled: true, unmeasured: { merges: 0 },
  });
  assert.equal(r.hours.length, 24);
  assert.deepEqual(r.hours[0], { hour: 0, before: 0, after: 1, difference: 1 });
  assert.deepEqual(r.hours[1], { hour: 1, before: 0, after: 1, difference: 1 });
  assert.deepEqual(r.hours[2], { hour: 2, before: 0, after: 0, difference: 0 });
  assert.deepEqual(r.changes.map((h) => [h.hour, h.difference]), [[0, 1], [1, 1], [10, -1], [23, -1]]);
});

test("AC-1913091-1: the 24 hourly counts reconcile to matched-days.mjs for each day", () => {
  const input = { release: RELEASE, repositories: [COVERED, PARTIAL] };
  const r = releaseHours(input);
  const source = matchedDays(releaseWindows(input)).matched;
  for (const day of ["before", "after"]) {
    assert.equal(r[day].hourly.reduce((a, b) => a + b, 0), source[day].merges, day);
    assert.equal(r[day].merges, source[day].merges, day);
    assert.equal(r[day].reconciled, true, day);
  }
});

test("AC-1913091-1: the CLI prints counts and UTC hours only, and exits 0", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(EXAMPLE));
  const ok = spawnSync(process.execPath, [SCRIPT, join(dir, "in.json")], { encoding: "utf8", env: safeEnv() });
  assert.equal(ok.status, 0, ok.stderr);
  const lines = ok.stdout.split("\n");
  assert.deepEqual(lines.slice(0, 4), [
    "matched sample: 1 of 1 repositories cover both days",
    "before (2026-12-01T00:00:00.000Z to 2026-12-02T00:00:00.000Z): merges 2, reconciled to matched-days",
    "after (2026-12-02T00:00:00.000Z to 2026-12-03T00:00:00.000Z): merges 2, reconciled to matched-days",
    "hour (offset from each day's start, UTC): before -> after (change)",
  ]);
  assert.equal(lines[4], "  +00h: 0 -> 1 (+1)");
  assert.equal(lines[5], "  +01h: 0 -> 1 (+1)");
  assert.equal(lines[27], "  +23h: 1 -> 0 (-1)");
  assert.equal(lines[28], "change by hour: +00h +1, +01h +1, +10h -1, +23h -1");
  assert.doesNotMatch(ok.stdout, /secret-alpha|in\.json/);
  const json = spawnSync(process.execPath, [SCRIPT, "--json", join(dir, "in.json")], { encoding: "utf8", env: safeEnv() });
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).after.hourly.slice(0, 3), [1, 1, 0]);
});

test("AC-1913091-1: a repository missing the day before is kept out of every hour and counted as unmeasured", () => {
  const r = releaseHours({ release: RELEASE, repositories: [COVERED, PARTIAL] });
  assert.deepEqual(r.repositories, { matched: 1, of: 2 });
  assert.deepEqual(r.unmeasured, { repositories: 1 });
  // PARTIAL's merge at 00:30 would otherwise make hour 0 read 2.
  assert.equal(r.after.hourly[0], 1);
  assert.equal(r.after.hourly[8], 0);
  assert.equal(r.after.merges, 2);
  assert.deepEqual(r.after.unmeasured, { merges: 2 });
  assert.deepEqual(r.before.unmeasured, { merges: 1 });
});

test("AC-1913091-2: with no repository covering both days the result is unavailable and every hour is uncovered, not zero", () => {
  for (const repositories of [[], [PARTIAL], [{ ...COVERED, observed: undefined }],
    // A partial day does not count: observation stops one second before the release day ends.
    [{ ...COVERED, observed: { start: BOTH.start, end: "2026-12-02T23:59:59Z" } }]]) {
    const r = releaseHours({ release: RELEASE, repositories });
    assert.equal(r.available, false, "absent evidence must not read as a measured result");
    assert.equal(r.repositories.matched, 0);
    for (const day of ["before", "after"]) {
      assert.equal(r[day].merges, null, day);
      assert.equal(r[day].reconciled, null, day);
      assert.deepEqual(r[day].hourly, Array(24).fill(null), day);
    }
    assert.ok(r.hours.every((h) => h.difference === null));
    assert.deepEqual(r.changes, []);
  }
  const partial = releaseHours({ release: RELEASE, repositories: [PARTIAL] });
  assert.deepEqual(partial.unmeasured, { repositories: 1 });
  assert.deepEqual(partial.before.unmeasured, { merges: 1 });
  assert.deepEqual(partial.after.unmeasured, { merges: 2 });
});

test("AC-1913091-2: a matched hour with no merges is a measured zero, distinct from an uncovered hour", () => {
  const r = releaseHours(EXAMPLE);
  assert.equal(r.after.hourly[5], 0);
  assert.equal(releaseHours({ release: RELEASE, repositories: [PARTIAL] }).after.hourly[5], null);
});

test("AC-1913091-2: the CLI flags unavailable results and missing evidence, and exits 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "partial.json", JSON.stringify({ release: RELEASE, repositories: [COVERED, PARTIAL] }));
  put(dir, "none.json", JSON.stringify({ release: RELEASE, repositories: [PARTIAL] }));
  put(dir, "bad.json", "{ not json");
  put(dir, "windows.json", JSON.stringify({ ...EXAMPLE, windows: {} }));
  put(dir, "norelease.json", JSON.stringify({ repositories: [COVERED] }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const partial = run(join(dir, "partial.json"));
  assert.equal(partial.status, 0, partial.stderr);
  assert.match(partial.stdout, /^matched sample: 1 of 2 repositories cover both days\n/);
  assert.match(partial.stdout, /missing evidence: 1 repositories not observed for both days, not counted \(merges before 1, after 2\)\n$/);
  const none = run(join(dir, "none.json"));
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /^unavailable: no repository covers both days \(0 of 1\); every hour is uncovered, not zero\n/);
  assert.doesNotMatch(none.stdout, /secret-beta/);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  const win = run(join(dir, "windows.json"));
  assert.equal(win.status, 2);
  assert.match(win.stderr, /windows: not accepted/);
  const noRelease = run(join(dir, "norelease.json"));
  assert.equal(noRelease.status, 2);
  assert.match(noRelease.stderr, /release: expected an ISO UTC time/);
  assert.equal(run().status, 2);
});
