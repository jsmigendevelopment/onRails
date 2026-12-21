// Tests for scripts/lean/slice-matched.mjs (#3099 slice 5): throughput for the same slice counts on both days.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { sliceMatched } from "../../scripts/lean/slice-matched.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-matched.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const DAY_TWO = { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" };

const at = (day, hour) => `${day.slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00Z`;
/** `slices` merged slice PRs of one parent, numbered from `first`, an hour apart from 01 UTC on `day`. */
const feature = (day, parent, slices, first) =>
  Array.from({ length: slices }, (_, i) => ({ kind: "merged", number: first + i, at: at(day, i + 1), parent, slices }));
const ordinary = (day, number, hour = 20) => ({ kind: "merged", number, at: at(day, hour) });

/** AC-12-5 example: a three-slice feature on both days, an extra five-slice feature on day two only. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [
        ...feature(WINDOWS.before.start, 10, 3, 1),
        ordinary(WINDOWS.before.start, 4),
        { kind: "fix-round", number: 1, round: "r1", status: "completed", at: at(WINDOWS.before.start, 1) },
        ...feature(WINDOWS.after.start, 20, 3, 11),
        ...feature(WINDOWS.after.start, 30, 5, 21),
        { kind: "fix-round", number: 21, round: "r1", status: "completed", at: at(WINDOWS.after.start, 1) },
      ],
    },
    // Covers day two only: left out of matched-days, so its slices never form a group.
    { name: "private-repo-b", observed: DAY_TWO, records: feature(WINDOWS.after.start, 40, 3, 1) },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12-5: the common-size comparison covers only the three-slice group, with excluded volume beside matched-days", () => {
  const dir = tmp("onrails-lean-slice-matched-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  // Unfiltered matched-days totals: 4 merges before (3 slice + 1 ordinary), 8 after (3 + 5), one repository of two.
  assert.equal(r.matchedDays.matched.repositories, 1);
  assert.equal(r.matchedDays.matched.of, 2);
  assert.equal(r.matchedDays.matched.before.merges, 4);
  assert.equal(r.matchedDays.matched.after.merges, 8);
  assert.equal(r.matchedDays.full.after.merges, 11);
  assert.deepEqual(r.sizes, [
    { slices: 3, before: { prs: 3, parents: 1 }, after: { prs: 3, parents: 1 }, common: true },
    { slices: 5, before: { prs: 0, parents: 0 }, after: { prs: 5, parents: 1 }, common: false },
  ]);
  assert.deepEqual(r.common.slices, [3]);
  assert.equal(r.common.before.merges, 3);
  assert.equal(r.common.after.merges, 3);
  assert.equal(r.common.difference.merges, 0);
  assert.equal(r.common.before.fixRounds, 1);
  assert.equal(r.common.after.fixRounds, 0);
  assert.deepEqual(r.excluded, {
    before: { merges: 1, slicePrs: 0, parents: 0, ordinaryPrs: 1 },
    after: { merges: 5, slicePrs: 5, parents: 1, ordinaryPrs: 0 },
  });
  // Common plus excluded reconcile to the unfiltered matched-days merges on each day.
  for (const n of ["before", "after"]) assert.equal(r.common[n].merges + r.excluded[n].merges, r.matchedDays.matched[n].merges);

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^matched comparison: 1 of 2 repositories cover both days$/m);
  assert.match(text.stdout, /^ {2}3 slices: before 3 PRs, 1 parents; after 3 PRs, 1 parents; common$/m);
  assert.match(text.stdout, /^ {2}5 slices: before 0 PRs, 0 parents; after 5 PRs, 1 parents; excluded$/m);
  assert.match(text.stdout, /^common-size comparison \(3 slices\):$/m);
  assert.match(text.stdout, /^ {2}before: merges 3, merges\/hour 0\.125,/m);
  assert.match(text.stdout, /^ {2}after: merges 3, merges\/hour 0\.125,/m);
  assert.match(text.stdout, /^excluded after: merges 5 of 8 \(slice PRs 5 from 1 parents, ordinary PRs 0\)$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json/);
});

test("contrast: both sizes on both days are all compared and nothing slice-sized is excluded", () => {
  const r = sliceMatched({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [
          ...feature(WINDOWS.before.start, 10, 3, 1),
          ...feature(WINDOWS.before.start, 11, 5, 4),
          ...feature(WINDOWS.after.start, 20, 3, 11),
          ...feature(WINDOWS.after.start, 21, 5, 14),
          ordinary(WINDOWS.after.start, 30),
        ],
      },
    ],
  });
  assert.deepEqual(r.common.slices, [3, 5]);
  assert.equal(r.common.before.merges, 8);
  assert.equal(r.common.after.merges, 8);
  assert.deepEqual(r.excluded.before, { merges: 0, slicePrs: 0, parents: 0, ordinaryPrs: 0 });
  assert.deepEqual(r.excluded.after, { merges: 1, slicePrs: 0, parents: 0, ordinaryPrs: 1 });
  assert.equal(r.matchedDays.matched.after.merges, 9);
});

test("a slice split across the release counts its PRs on each day; replayed merges count for nothing", () => {
  const r = sliceMatched({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [
          ...feature(WINDOWS.before.start, 10, 3, 1).slice(0, 2),
          { ...feature(WINDOWS.after.start, 10, 3, 1)[2] },
          { kind: "merged", number: 9, at: at(WINDOWS.after.start, 9), parent: 10, slices: 3, replayed: true },
        ],
      },
    ],
  });
  assert.deepEqual(r.sizes, [{ slices: 3, before: { prs: 2, parents: 1 }, after: { prs: 1, parents: 1 }, common: true }]);
  assert.equal(r.common.after.merges, 1);
});

test("empty input is not a success: no common size exits 1 and says nothing was compared", () => {
  const dir = tmp("onrails-lean-slice-matched-");
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "ordinary.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: [ordinary(WINDOWS.before.start, 1)] }] }));
  for (const file of ["empty.json", "ordinary.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(JSON.parse(r.stdout).common, null);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^common-size comparison: no slice count is present on both days; nothing to compare$/m);
  }
  assert.equal(sliceMatched({ windows: WINDOWS, repositories: [] }).excluded.before.merges, 0);
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-matched-");
  const clash = [...feature(WINDOWS.before.start, 10, 3, 1), { kind: "merged", number: 9, at: at(WINDOWS.after.start, 1), parent: 10, slices: 4 }];
  put(dir, "clash.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records: clash }] }));
  put(dir, "half.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records: [{ kind: "merged", number: 1, at: at(WINDOWS.before.start, 1), parent: 10 }] }] }));
  put(dir, "bad.json", "{ not json");
  const clashRun = run(join(dir, "clash.json"));
  assert.equal(clashRun.status, 2);
  assert.match(clashRun.stderr, /records\[3\]\.slices: the parent has another slice count/);
  const half = run(join(dir, "half.json"));
  assert.equal(half.status, 2);
  assert.match(half.stderr, /records\[0\]\.slices: expected a positive integer with parent/);
  assert.doesNotMatch(clashRun.stderr + half.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});

// #3969 slice 4: like-sized features compared across different ways of splitting PRs, from explicit coverage only.
const covered = (day, hour, number, parent, slices, covers) => ({ kind: "merged", number, at: at(day, hour), parent, slices, covers });

/** AC-12211139003-4 example: a three-slice feature each day, shipped as three PRs before and as one whole PR after. */
const SPLITS = {
  windows: WINDOWS,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [
        covered(WINDOWS.before.start, 1, 1, 10, 3, [1]),
        covered(WINDOWS.before.start, 2, 2, 10, 3, [2]),
        covered(WINDOWS.before.start, 3, 3, 10, 3, [3]),
        covered(WINDOWS.after.start, 4, 11, 20, 3, [3, 1, 2]),
      ],
    },
  ],
};

test("AC-12211139003-4: three PRs and one whole PR each complete one three-slice feature; the raw 3-to-1 merges stay visible", () => {
  const dir = tmp("onrails-lean-slice-matched-");
  put(dir, "splits.json", JSON.stringify(SPLITS));
  const json = run("--json", join(dir, "splits.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  // Raw merges are unchanged: three before, one after, in the PR groups and the common-size comparison.
  assert.equal(r.matchedDays.matched.before.merges, 3);
  assert.equal(r.matchedDays.matched.after.merges, 1);
  assert.deepEqual(r.sizes, [{ slices: 3, before: { prs: 3, parents: 1 }, after: { prs: 1, parents: 1 }, common: true }]);
  assert.equal(r.common.before.merges, 3);
  assert.equal(r.common.after.merges, 1);
  // Both days qualify for the three-slice feature comparison: one feature each.
  assert.deepEqual(r.features.sizes, [
    {
      slices: 3,
      before: { features: 1, prs: 3, newSlices: 3, repeated: 0 },
      after: { features: 1, prs: 1, newSlices: 3, repeated: 0 },
      common: true,
    },
  ]);
  assert.deepEqual(r.features.comparison, {
    slices: [3],
    before: { features: 1, prs: 3, repeated: 0 },
    after: { features: 1, prs: 1, repeated: 0 },
  });
  assert.deepEqual(r.features.unknown, { before: { prs: 0, parents: 0 }, after: { prs: 0, parents: 0 } });

  const text = run(join(dir, "splits.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ {2}3 slices: before 3 PRs, 1 parents; after 1 PRs, 1 parents; common$/m);
  assert.match(text.stdout, /^ {2}3 slices: before 1 features, 3 PRs, 3 new, 0 repeated; after 1 features, 1 PRs, 3 new, 0 repeated; common$/m);
  assert.match(text.stdout, /^feature comparison \(3 slices\): before 1 features from 3 PRs, 0 repeated; after 1 features from 1 PRs, 0 repeated$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|splits\.json/);
});

test("AC-12211139003-4: unknown coverage stays out of the feature comparison; a whole PR is never assumed to cover every slice", () => {
  const records = [
    covered(WINDOWS.before.start, 1, 1, 10, 3, [1]),
    covered(WINDOWS.before.start, 2, 2, 10, 3, [2]),
    covered(WINDOWS.before.start, 3, 3, 10, 3, [3]),
    { kind: "merged", number: 11, at: at(WINDOWS.after.start, 4), parent: 20, slices: 3 },
  ];
  const r = sliceMatched({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records }] });
  // The PR groups still count the unknown PR, so the raw 3-to-1 merges stay visible.
  assert.deepEqual(r.sizes, [{ slices: 3, before: { prs: 3, parents: 1 }, after: { prs: 1, parents: 1 }, common: true }]);
  assert.equal(r.common.after.merges, 1);
  assert.deepEqual(r.features.sizes, [
    { slices: 3, before: { features: 1, prs: 3, newSlices: 3, repeated: 0 }, after: { features: 0, prs: 0, newSlices: 0, repeated: 0 }, common: false },
  ]);
  assert.equal(r.features.comparison, null);
  assert.deepEqual(r.features.unknown, { before: { prs: 0, parents: 0 }, after: { prs: 1, parents: 1 } });
});

test("a later PR covering an already delivered slice is a repeated contribution, not a new feature", () => {
  const records = [
    ...SPLITS.repositories[0].records,
    covered(WINDOWS.after.start, 5, 12, 10, 3, [2]),
  ];
  const r = sliceMatched({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records }] });
  assert.deepEqual(r.features.sizes[0].after, { features: 1, prs: 2, newSlices: 3, repeated: 1 });
  assert.deepEqual(r.features.comparison.after, { features: 1, prs: 2, repeated: 1 });
  // The same parent and slice numbers in another repository count separately.
  const two = sliceMatched({
    windows: WINDOWS,
    repositories: [
      { name: "a", observed: BOTH, records: SPLITS.repositories[0].records },
      { name: "b", observed: BOTH, records: [covered(WINDOWS.after.start, 6, 1, 10, 3, [1, 2, 3])] },
    ],
  });
  assert.deepEqual(two.features.sizes[0].after, { features: 2, prs: 2, newSlices: 6, repeated: 0 });
});

test("input without coverage data reports exactly as before: no feature section", () => {
  const dir = tmp("onrails-lean-slice-matched-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const r = JSON.parse(run("--json", join(dir, "example.json")).stdout);
  assert.equal("features" in r, false);
  assert.doesNotMatch(run(join(dir, "example.json")).stdout, /feature|unknown coverage/);
});

test("bad coverage exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-matched-");
  const one = (rec) => JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records: [rec] }] });
  const base = { kind: "merged", number: 1, at: at(WINDOWS.before.start, 1) };
  const cases = [
    [{ ...base, parent: 10, slices: 3, covers: [4] }, /records\[0\]\.covers: expected slice numbers from 1 to slices/],
    [{ ...base, parent: 10, slices: 3, covers: [] }, /records\[0\]\.covers: expected a non-empty array/],
    [{ ...base, parent: 10, slices: 3, covers: [1, 1] }, /records\[0\]\.covers: a slice number is listed twice/],
    [{ ...base, covers: [1] }, /records\[0\]\.covers: expected parent and slices/],
  ];
  cases.forEach(([rec, reason], k) => {
    put(dir, `c${k}.json`, one(rec));
    const res = run(join(dir, `c${k}.json`));
    assert.equal(res.status, 2);
    assert.match(res.stderr, reason);
    assert.doesNotMatch(res.stderr, /private-repo|\.json|2026-/);
  });
});
