// Tests for scripts/lean/release-branches.mjs (#3059 slice 5): each release day's matched merges split by saved base
// ref. Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { matchedDays } from "../../scripts/lean/matched-days.mjs";
import { releaseWindows } from "../../scripts/lean/release-days.mjs";
import { releaseBranches } from "../../scripts/lean/release-branches.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-branches.mjs", import.meta.url));
const RELEASE = "2026-12-02T00:00:00Z";
const RELEASE_MS = Date.parse(RELEASE);
const BOTH = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
const FROM_RELEASE = { start: RELEASE, end: "2026-12-04T00:00:00Z" };
const at = (minutes) => new Date(RELEASE_MS + minutes * 60000).toISOString();
const merged = (number, minutes, baseRef) => ({ kind: "merged", number, at: at(minutes), ...(baseRef === undefined ? {} : { baseRef }) });

// Each day: two PRs into aimain and one promotion PR into main, every merge with its saved base ref. A repository that
// reports only from the release adds two merges outside the match.
const EXAMPLE = {
  release: RELEASE,
  repositories: [
    { name: "secret-alpha", observed: BOTH, records: [
      merged(1, -600, "aimain"), merged(2, -300, "aimain"), merged(3, -60, "main"),
      merged(10, 0, "aimain"), merged(11, 120, "aimain"), merged(12, 1439, "main"),
    ] },
    { name: "secret-gamma", observed: FROM_RELEASE, records: [merged(1, 10, "aimain"), merged(2, 20, "main")] },
  ],
};

const DAY = {
  available: true,
  merges: 3,
  byBaseRef: { aimain: 2, main: 1 },
  missingBaseRef: 0,
  reconciles: true,
  intoStable: { merges: 1, of: 3, share: 0.333 },
};

test("AC-1913095-1: each day splits three matched merges into two into aimain and one into main", () => {
  const r = releaseBranches(EXAMPLE);
  assert.equal(r.stable, "main");
  assert.deepEqual(r.repositories, { matched: 1, of: 2 });
  assert.deepEqual(r.before, { ...DAY, outsideMatch: 0 });
  assert.deepEqual(r.after, { ...DAY, outsideMatch: 2 });
  assert.deepEqual(r.measured, { days: 2, of: 2 });
});

test("AC-1913095-1: the split keeps matched-days.mjs's total and puts missing refs in their own group", () => {
  const { full, matched } = matchedDays(releaseWindows(EXAMPLE));
  const r = releaseBranches(EXAMPLE);
  for (const d of ["before", "after"]) {
    assert.equal(r[d].merges, matched[d].merges);
    assert.equal(r[d].merges + r[d].outsideMatch, full[d].merges);
  }
  // One more matched merge on the release day, saved without a base ref: the total is 4, the split stays 2 and 1.
  const withMissing = structuredClone(EXAMPLE);
  withMissing.repositories[0].records.push(merged(13, 600));
  const m = releaseBranches(withMissing);
  assert.equal(m.after.merges, 4);
  assert.deepEqual(m.after.byBaseRef, { aimain: 2, main: 1 });
  assert.equal(m.after.missingBaseRef, 1);
  assert.equal(m.after.reconciles, true);
  assert.deepEqual(m.after.intoStable, { merges: 1, of: 3, share: 0.333 }, "a missing ref stays out of the stable denominator");
});

test("AC-1913095-1: a PR counts once, under its earliest counted merge's ref; replayed records count for nothing", () => {
  const input = { release: RELEASE, repositories: [{ name: "x", observed: BOTH, records: [
    merged(5, 30, "aimain"), merged(5, 90, "main"),
    { ...merged(6, 40, "main"), replayed: true },
    merged(7, -30, "aimain"),
  ] }] };
  const r = releaseBranches(input);
  assert.equal(r.after.merges, 1);
  assert.deepEqual(r.after.byBaseRef, { aimain: 1 });
  assert.deepEqual(r.after.intoStable, { merges: 0, of: 1, share: 0 });
});

test("AC-1913095-2: with no repository covering both days the split is unavailable, not zero, and out of the measured days", () => {
  for (const repositories of [
    [],
    [EXAMPLE.repositories[1]],
    // Missing input: the observation stops one second before the release day ends.
    [{ ...EXAMPLE.repositories[0], observed: { start: BOTH.start, end: "2026-12-02T23:59:59Z" } }],
    // Missing input: no observed span at all.
    [{ name: "x", records: EXAMPLE.repositories[0].records }],
  ]) {
    const r = releaseBranches({ release: RELEASE, repositories });
    assert.equal(r.repositories.matched, 0);
    for (const d of ["before", "after"]) {
      assert.equal(r[d].available, false);
      assert.equal(r[d].reason, "no repository covers both days");
      assert.equal(r[d].byBaseRef, undefined, "absent evidence must not be credited with a split");
      assert.equal(r[d].intoStable, undefined);
    }
    assert.deepEqual(r.measured, { days: 0, of: 2 });
  }
});

test("AC-1913095-2: a covered day whose merges have no saved base ref is unavailable and leaves the measured denominator", () => {
  const input = structuredClone(EXAMPLE);
  for (const rec of input.repositories[0].records) if (Date.parse(rec.at) < RELEASE_MS) delete rec.baseRef;
  const r = releaseBranches(input);
  assert.deepEqual(r.before, {
    available: false,
    reason: "no matched merge has a saved base ref",
    merges: 3,
    byBaseRef: {},
    missingBaseRef: 3,
    outsideMatch: 0,
    reconciles: true,
  });
  assert.equal(r.after.available, true);
  assert.deepEqual(r.measured, { days: 1, of: 2 });
  const quiet = { release: RELEASE, repositories: [{ name: "q", observed: BOTH, records: [] }] };
  assert.equal(releaseBranches(quiet).after.reason, "no matched merges on this day");
});

test("AC-1913095-1: the CLI prints base refs and counts without repository names, and exits 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(EXAMPLE));
  put(dir, "none.json", JSON.stringify({ release: RELEASE, repositories: [] }));
  put(dir, "bad.json", "{ not json");
  put(dir, "windows.json", JSON.stringify({ ...EXAMPLE, windows: {} }));
  const badRef = structuredClone(EXAMPLE);
  badRef.repositories[0].records[0].baseRef = "secret title with spaces";
  put(dir, "ref.json", JSON.stringify(badRef));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "in.json"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, [
    "matched: 1 of 2 repositories cover both release days",
    "  before: matched merges 3: aimain 2, main 1; missing base ref 0; into stable (main) 1 of 3 recorded; merges outside the match 0",
    "  after: matched merges 3: aimain 2, main 1; missing base ref 0; into stable (main) 1 of 3 recorded; merges outside the match 2",
    "measured days: 2 of 2",
    "base ref counts reconcile with the matched report",
    "a base ref is where a pull request merged, not a deployment",
    "",
  ].join("\n"));
  assert.doesNotMatch(ok.stdout, /secret-|in\.json/);
  const json = run("--json", join(dir, "in.json"));
  assert.equal(json.status, 0);
  assert.doesNotMatch(json.stdout, /secret-/);
  assert.deepEqual(JSON.parse(json.stdout).after.byBaseRef, { aimain: 2, main: 1 });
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
  const ref = run(join(dir, "ref.json"));
  assert.equal(ref.status, 2);
  assert.match(ref.stderr, /records\[0\]\.baseRef: expected a saved branch name/);
  assert.doesNotMatch(ref.stderr, /secret/);
  assert.equal(run().status, 2);
});
