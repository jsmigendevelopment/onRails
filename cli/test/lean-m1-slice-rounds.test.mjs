// Tests for scripts/lean/slice-rounds.mjs (#3099 slice 2): fix rounds per merged slice. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compareWindows } from "../../scripts/lean/compare-windows.mjs";
import { sliceRounds } from "../../scripts/lean/slice-rounds.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-rounds.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };

const at = (hour, day = 1) => `2026-12-0${day}T${String(hour).padStart(2, "0")}:00:00Z`;
const slice = (number, parent, hour, day = 1) => ({ kind: "merged", number, at: at(hour, day), parent, slices: 2 });
const fix = (number, round, extra = {}) => ({ kind: "fix-round", number, round, status: "completed", at: at(0), ...extra });
const input = (records, observed = BOTH) => ({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed, records }] });
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

// AC-12-2 example: two sibling slices of one parent, each with one completed round "r1", and a replay of the first.
const EXAMPLE = input([
  slice(1, 10, 3),
  fix(1, "r1"),
  slice(2, 10, 5),
  fix(2, "r1"),
  fix(1, "r1", { replayed: true }),
  fix(1, "r2", { replayed: true }),
]);

test("AC-12-2: sibling slices with the same round number both count; a replay of the first leaves one round per merged slice", () => {
  const r = sliceRounds(EXAMPLE);
  assert.deepEqual(r.before.slices, {
    merges: 2,
    fixRounds: 2,
    fixRoundsPerMergedSlice: 1,
    parents: 1,
    groups: { zero: 0, one: 2, two: 0, moreThanTwo: 0 },
  });
  assert.deepEqual(r.before.ordinary, { merges: 0 });
  assert.deepEqual(r.before.coverage, { repositories: 1, missing: 0, complete: true });
  // The second day has no merged slice: unmeasured, not zero.
  assert.equal(r.after.slices.merges, 0);
  assert.equal(r.after.slices.fixRoundsPerMergedSlice, null);
  assert.equal(r.measured, true);
  // Same totals as the day report, whose defaults stay untouched.
  const day = compareWindows(EXAMPLE).before;
  assert.equal(r.before.slices.fixRounds, day.fixRounds);
  assert.equal(r.before.slices.merges, day.merges);

  const dir = tmp("onrails-lean-slice-rounds-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "before: merged slices 2 from 1 parents, fix rounds 2, per merged slice 1; 0 rounds 0, 1 round 2, 2 rounds 0, more than 2 rounds 0; ordinary PRs 0; coverage complete",
    "after: merged slices 0 from 0 parents, fix rounds 0, per merged slice unmeasured; 0 rounds 0, 1 round 0, 2 rounds 0, more than 2 rounds 0; ordinary PRs 0; coverage complete",
    "",
  ].join("\n"));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).before.slices.fixRoundsPerMergedSlice, 1);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json/);
});

test("contrast: the same two rounds on one slice split the groups, and an ordinary PR's rounds stay out of the slices", () => {
  const r = sliceRounds(
    input([
      slice(1, 10, 3, 2),
      fix(1, "r1"),
      fix(1, "r2"),
      slice(2, 10, 5, 2),
      slice(3, 11, 6, 2),
      fix(3, "r1"),
      { kind: "merged", number: 4, at: at(7, 2) },
      fix(4, "r1"),
      fix(4, "r2"),
      fix(4, "r3"),
    ]),
  );
  assert.deepEqual(r.after.slices, {
    merges: 3,
    fixRounds: 3,
    fixRoundsPerMergedSlice: 1,
    parents: 2,
    groups: { zero: 1, one: 1, two: 1, moreThanTwo: 0 },
  });
  assert.deepEqual(r.after.ordinary, { merges: 1 });
  assert.equal(r.before.slices.merges, 0);
});

test("a repository whose observed span misses a window is reported as missing coverage, by count only", () => {
  const dayTwo = input([slice(1, 10, 3, 2), fix(1, "r1")], { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" });
  const r = sliceRounds(dayTwo);
  assert.deepEqual(r.before.coverage, { repositories: 1, missing: 1, complete: false });
  assert.deepEqual(r.after.coverage, { repositories: 1, missing: 0, complete: true });
  assert.equal(r.after.slices.fixRoundsPerMergedSlice, 1);
  const dir = tmp("onrails-lean-slice-rounds-");
  put(dir, "day-two.json", JSON.stringify(dayTwo));
  const out = run(join(dir, "day-two.json"));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^before: .*; coverage 1 of 1 repositories missing$/m);
});

test("empty input is not a success: no merged slice exits 1 and says nothing was measured", () => {
  const dir = tmp("onrails-lean-slice-rounds-");
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "ordinary.json", JSON.stringify(input([{ kind: "merged", number: 1, at: at(3) }, fix(1, "r1")])));
  for (const file of ["empty.json", "ordinary.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(JSON.parse(r.stdout).measured, false);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^no merged slice in either window; nothing measured$/m);
  }
  assert.deepEqual(sliceRounds({ windows: WINDOWS, repositories: [] }).before.coverage, { repositories: 0, missing: 0, complete: false });
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-rounds-");
  put(dir, "clash.json", JSON.stringify(input([slice(1, 10, 3), { kind: "merged", number: 1, at: at(4), parent: 11 }])));
  put(dir, "parent.json", JSON.stringify(input([{ kind: "merged", number: 1, at: at(3), parent: "x" }])));
  put(dir, "bad.json", "{ not json");
  const clash = run(join(dir, "clash.json"));
  assert.equal(clash.status, 2);
  assert.match(clash.stderr, /records\[1\]\.parent: the PR has another parent/);
  const parent = run(join(dir, "parent.json"));
  assert.equal(parent.status, 2);
  assert.match(parent.stderr, /records\[0\]\.parent: expected a positive integer/);
  assert.doesNotMatch(clash.stderr + parent.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});
