// Tests for scripts/lean/matched-days.mjs (#2545): the matched comparison over repositories covering both days.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { matchedDays } from "../../scripts/lean/matched-days.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/matched-days.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const DAY_TWO = { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" };

/** `count` merges with numbers from `first`, spread evenly inside the day starting at `day`. */
function merges(count, day, first = 1) {
  const step = Math.floor((24 * 3600000) / count);
  return Array.from({ length: count }, (_, i) => ({ kind: "merged", number: first + i, at: new Date(Date.parse(day) + i * step).toISOString() }));
}

/** The AC-2545-1 example: repo-a covers both days with 24 and 48 merges, repo-b only day two with 24. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [
    { name: "private-repo-a", observed: BOTH, records: [...merges(24, WINDOWS.before.start), ...merges(48, WINDOWS.after.start, 100)] },
    { name: "private-repo-b", observed: DAY_TWO, records: merges(24, WINDOWS.after.start) },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-2545-1: the real report on the example shows 1 and 2 merges per hour over one repository", () => {
  const dir = tmp("onrails-lean-matched-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const { matched, full } = JSON.parse(json.stdout);
  assert.equal(matched.repositories, 1);
  assert.equal(matched.of, 2);
  assert.equal(matched.before.merges, 24);
  assert.equal(matched.after.merges, 48);
  assert.equal(matched.before.mergesPerHour, 1);
  assert.equal(matched.after.mergesPerHour, 2);
  assert.equal(matched.difference.mergesPerHour, 1);
  assert.equal(matched.difference.complete, true);
  // The full view is unchanged: day two counts both repositories and day one's missing coverage stays visible.
  assert.equal(full.after.mergesPerHour, 3);
  assert.deepEqual(full.before.coverage, { repositories: 2, missing: 1, complete: false });

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ {2}coverage: missing for 1 of 2 repositories$/m);
  assert.match(text.stdout, /^matched comparison: 1 of 2 repositories cover both days$/m);
  assert.match(text.stdout, /^ {2}before: merges 24, merges\/hour 1,/m);
  assert.match(text.stdout, /^ {2}after: merges 48, merges\/hour 2,/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json/);
});

test("the full report is exactly the compare-windows report", () => {
  const r = matchedDays(EXAMPLE);
  assert.equal(r.full.before.merges, 24);
  assert.equal(r.full.after.merges, 72);
  assert.equal(r.full.difference.complete, false);
});

test("a repository with no observed span or a partial one is left out of the matched view", () => {
  const partial = { start: "2026-12-01T06:00:00Z", end: "2026-12-03T00:00:00Z" };
  const r = matchedDays({
    windows: WINDOWS,
    repositories: [
      { name: "a", observed: BOTH, records: merges(2, WINDOWS.before.start) },
      { name: "b", observed: partial, records: merges(5, WINDOWS.after.start) },
      { name: "c", records: merges(5, WINDOWS.after.start) },
    ],
  });
  assert.equal(r.matched.repositories, 1);
  assert.equal(r.matched.before.merges, 2);
  assert.equal(r.matched.after.merges, 0);
});

test("AC-Lean-Windows-1: overlapping windows are refused with exit 2; adjacent ones count a boundary merge only after", () => {
  const overlap = { before: WINDOWS.before, after: { start: "2026-12-01T23:00:00Z", end: "2026-12-02T23:00:00Z" } };
  const repos = [{ name: "private-repo-a", observed: BOTH, records: [{ kind: "merged", number: 1, at: "2026-12-01T23:30:00Z" }] }];
  assert.throws(() => matchedDays({ windows: overlap, repositories: repos }), /windows\.after\.start: must be at or after windows\.before\.end/);
  const dir = tmp("onrails-lean-matched-");
  put(dir, "overlap.json", JSON.stringify({ windows: overlap, repositories: repos }));
  const r = run(join(dir, "overlap.json"));
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^matched-days: windows\.after\.start: must be at or after windows\.before\.end/);
  assert.doesNotMatch(r.stderr, /private-repo|overlap\.json|2026-/);
  const boundary = [{ kind: "merged", number: 2, at: WINDOWS.before.end }];
  const adjacent = matchedDays({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: boundary }] });
  assert.equal(adjacent.matched.before.merges, 0);
  assert.equal(adjacent.matched.after.merges, 1);
  assert.equal(adjacent.full.before.merges, 0);
  assert.equal(adjacent.full.after.merges, 1);
});

test("no repository covering both days says so, and bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-matched-");
  put(dir, "none.json", JSON.stringify({ windows: WINDOWS, repositories: [EXAMPLE.repositories[1]] }));
  put(dir, "twice.json", JSON.stringify({ windows: WINDOWS, repositories: [EXAMPLE.repositories[0], EXAMPLE.repositories[0]] }));
  put(dir, "bad.json", "{ not json");
  const none = run(join(dir, "none.json"));
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /^matched comparison: 0 of 1 repositories cover both days; nothing to compare$/m);
  const twice = run(join(dir, "twice.json"));
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /repositories\[1\]\.name: repeats repositories\[0\]/);
  assert.doesNotMatch(twice.stderr, /private-repo/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
});
