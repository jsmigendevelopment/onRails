// Tests for scripts/lean/slice-span.mjs (#3099 slice 4): time from the first to the final slice merge.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { sliceSpan } from "../../scripts/lean/slice-span.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-span.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const D1 = WINDOWS.before.start;
const D2 = WINDOWS.after.start;

const at = (day, hour) => `${day.slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00Z`;
const slice = (day, number, hour, parent, slices) => ({ kind: "merged", number, at: at(day, hour), parent, slices });

/** AC-12-4 example: three slices of one issue merge at 01, 02 and 05 UTC; another issue has merged one of its two slices. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [
        slice(D1, 1, 1, 10, 3), slice(D1, 2, 2, 10, 3), slice(D1, 3, 5, 10, 3), slice(D1, 4, 3, 11, 2),
        { kind: "merged", number: 5, at: at(D1, 7) },
      ],
    },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12-4: slices at 01, 02 and 05 UTC span four hours; an issue missing a slice has no completion duration", () => {
  const dir = tmp("onrails-lean-slice-span-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.deepEqual(r.overall, { completed: 1, minHours: 4, medianHours: 4, maxHours: 4 });
  assert.deepEqual(r.byWindow.before, { completed: 1, minHours: 4, medianHours: 4, maxHours: 4 });
  assert.deepEqual(r.byWindow.after, { completed: 0, minHours: null, medianHours: null, maxHours: null });
  assert.deepEqual(r.parents, { total: 2, completed: 1, noDuration: 1 });

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ {2}overall: 1 completed; span min 4 h, median 4 h, max 4 h$/m);
  assert.match(text.stdout, /^ {2}completed in after: 0 completed; span min none, median none, max none$/m);
  assert.match(text.stdout, /^parents without a completion duration \(a slice not merged\): 1 of 2$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json|2026-/);
});

test("contrast: spans across the release and a single-slice parent give exact statistics per completion window", () => {
  const r = sliceSpan({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [
          // 22:00 day one to 04:00 day two: six hours, completed after the release.
          slice(D1, 1, 22, 10, 2),
          slice(D2, 2, 4, 10, 2),
          // One slice: completes at its own merge, a zero-hour span.
          slice(D2, 3, 8, 11, 1),
          // 03:00 to 05:00 on day two: two hours. A later replayed merge does not stretch it.
          slice(D2, 4, 3, 12, 2),
          slice(D2, 5, 5, 12, 2),
          { ...slice(D2, 5, 9, 12, 2), replayed: true },
        ],
      },
    ],
  });
  assert.deepEqual(r.byWindow.after, { completed: 3, minHours: 0, medianHours: 2, maxHours: 6 });
  assert.deepEqual(r.byWindow.before.completed, 0);
  assert.deepEqual(r.parents, { total: 3, completed: 3, noDuration: 0 });
  assert.equal(sliceSpan({ windows: WINDOWS, repositories: [{ name: "a", records: [slice(D1, 1, 1, 10, 2), slice(D1, 2, 4, 10, 2), slice(D1, 3, 2, 11, 2), slice(D1, 4, 4, 11, 2)] }] }).overall.medianHours, 2.5);
});

test("duplicate merges use the earliest time and parent numbers stay scoped to their repository", () => {
  const r = sliceSpan({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [slice(D1, 1, 1, 10, 2), slice(D1, 1, 8, 10, 2), slice(D1, 2, 3, 10, 2)],
      },
      {
        name: "b",
        observed: BOTH,
        records: [slice(D2, 1, 1, 10, 1), slice(D2, 2, 10, 40, 4)],
      },
    ],
  });
  assert.deepEqual(r.byWindow.before, { completed: 1, minHours: 2, medianHours: 2, maxHours: 2 });
  assert.deepEqual(r.byWindow.after, { completed: 1, minHours: 0, medianHours: 0, maxHours: 0 });
  assert.deepEqual(r.parents, { total: 3, completed: 2, noDuration: 1 });
});

test("empty input is not a success: no completed parent exits 1 and says nothing was measured", () => {
  const dir = tmp("onrails-lean-slice-span-");
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "partial.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: [slice(D1, 1, 1, 10, 2)] }] }));
  for (const file of ["empty.json", "partial.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(JSON.parse(r.stdout).measured, false);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^nothing measured: no parent has merged all its slices$/m);
  }
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-span-");
  put(dir, "extra.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records: [slice(D1, 1, 1, 10, 1), slice(D1, 2, 2, 10, 1)] }] }));
  put(dir, "clash.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records: [slice(D1, 1, 1, 10, 2), slice(D1, 2, 2, 10, 3)] }] }));
  put(dir, "half.json", JSON.stringify({
    windows: WINDOWS,
    repositories: [{ name: "private-repo-a", observed: BOTH, records: [{ kind: "merged", number: 1, at: at(D1, 1), parent: 10 }] }],
  }));
  put(dir, "bad.json", "{ not json");
  const extra = run(join(dir, "extra.json"));
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /repositories\[0\]: a parent has more merged slice PRs than its slice count/);
  const clash = run(join(dir, "clash.json"));
  assert.equal(clash.status, 2);
  assert.match(clash.stderr, /records\[1\]\.slices: the parent has another slice count/);
  const half = run(join(dir, "half.json"));
  assert.equal(half.status, 2);
  assert.match(half.stderr, /records\[0\]\.slices: expected a positive integer with parent/);
  assert.doesNotMatch(extra.stderr + clash.stderr + half.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});

// #3969 slice 3: completion from the first verified coverage of each required slice.
const covered = (day, number, hour, parent, slices, covers) => ({ ...slice(day, number, hour, parent, slices), covers });

test("AC-12211139003-3: a repeated slice leaves the parent incomplete; covering slice 3 at 05 gives four hours; a later 3 changes nothing", () => {
  const partial = [covered(D1, 1, 1, 10, 3, [1, 2]), covered(D1, 2, 2, 10, 3, [2])];
  const incomplete = sliceSpan({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: partial }] });
  assert.deepEqual(incomplete.parents, { total: 1, completed: 0, noDuration: 1, fromCoverage: 1 });
  assert.equal(incomplete.measured, false);

  const done = [...partial, covered(D1, 3, 5, 10, 3, [3])];
  const complete = sliceSpan({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: done }] });
  assert.deepEqual(complete.overall, { completed: 1, minHours: 4, medianHours: 4, maxHours: 4 });
  assert.deepEqual(complete.byWindow.before, { completed: 1, minHours: 4, medianHours: 4, maxHours: 4 });
  assert.deepEqual(complete.parents, { total: 1, completed: 1, noDuration: 0, fromCoverage: 1 });

  // A fourth PR repeats slice 3 the next day: more PRs than slices is not refused here, and the span stays four hours.
  const dir = tmp("onrails-lean-slice-span-");
  put(dir, "repeat.json", JSON.stringify({
    windows: WINDOWS,
    repositories: [{ name: "private-repo-a", observed: BOTH, records: [...done, covered(D2, 4, 9, 10, 3, [3])] }],
  }));
  const json = run("--json", join(dir, "repeat.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.deepEqual(r.overall, complete.overall);
  assert.deepEqual(r.byWindow.after, { completed: 0, minHours: null, medianHours: null, maxHours: null });
  assert.equal(r.windows.after.merges, 1, "the repeat still counts as a merged PR in the window totals");
  const text = run(join(dir, "repeat.json"));
  assert.match(text.stdout, /^ {2}overall: 1 completed; span min 4 h, median 4 h, max 4 h$/m);
  assert.match(text.stdout, /^parents measured from slice coverage \(first verified to every slice covered\): 1 of 1$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|repeat\.json|2026-/);
});

test("coverage: a record without covers is unknown coverage, never every slice; reports without coverage keep their shape", () => {
  const r = sliceSpan({
    windows: WINDOWS,
    repositories: [{ name: "a", observed: BOTH, records: [covered(D1, 1, 1, 10, 3, [1]), slice(D1, 2, 2, 10, 3), slice(D1, 3, 3, 10, 3)] }],
  });
  assert.deepEqual(r.parents, { total: 1, completed: 0, noDuration: 1, fromCoverage: 1 });
  const plain = sliceSpan(EXAMPLE);
  assert.equal("fromCoverage" in plain.parents, false);
  const dir = tmp("onrails-lean-slice-span-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  assert.doesNotMatch(run(join(dir, "example.json")).stdout, /slice coverage/);
});

test("coverage: bad covers lists exit 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-span-");
  const bad = {
    range: [covered(D1, 1, 1, 10, 2, [3])],
    empty: [covered(D1, 1, 1, 10, 2, [])],
    orphan: [{ kind: "merged", number: 1, at: at(D1, 1), covers: [1] }],
    clash: [covered(D1, 1, 1, 10, 2, [1]), covered(D1, 1, 2, 10, 2, [2])],
  };
  for (const [name, records] of Object.entries(bad)) {
    put(dir, `${name}.json`, JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records }] }));
    const r = run(join(dir, `${name}.json`));
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /\.covers: /, name);
    assert.doesNotMatch(r.stderr, /private-repo|\.json|2026-/, name);
  }
});
