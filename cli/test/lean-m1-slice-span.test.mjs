// Tests for scripts/lean/slice-span.mjs (#3099 slice 4): time from first to final slice merge. Synthetic input only.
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

const at = (day, hour) => `2026-12-0${day}T${String(hour).padStart(2, "0")}:00:00Z`;
const slice = (number, day, hour, parent, slices) => ({ kind: "merged", number, at: at(day, hour), parent, slices });

/** AC-12-4 example: parent 10's three slices merge at 01, 02 and 05 UTC; parent 20 has two of its three merged. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [
        slice(1, 1, 1, 10, 3),
        slice(2, 1, 2, 10, 3),
        slice(3, 1, 5, 10, 3),
        slice(4, 1, 3, 20, 3),
        slice(5, 1, 6, 20, 3),
        { kind: "merged", number: 6, at: at(1, 7) },
      ],
    },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12-4: slices at 01, 02 and 05 UTC give a four-hour span; the parent missing a slice has no duration", () => {
  const dir = tmp("onrails-lean-slice-span-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.equal(r.parents, 2);
  assert.deepEqual(r.completed, { count: 1, medianHours: 4, meanHours: 4, minHours: 4, maxHours: 4, spansHours: [4] });
  assert.deepEqual(r.incomplete, { parents: 1, mergedSlices: 2, requiredSlices: 3 });
  assert.equal(r.byFinalMergeWindow.before.count, 1);
  assert.equal(r.byFinalMergeWindow.after.count, 0);
  assert.equal(r.byFinalMergeWindow.after.medianHours, null);
  assert.equal(r.byFinalMergeWindow.neither.count, 0);

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^sliced parents: 2 \(1 completed, 1 incomplete\)$/m);
  assert.match(text.stdout, /^completed span \(first to final slice merge\): median 4 h, mean 4 h, min 4 h, max 4 h$/m);
  assert.match(text.stdout, /^ {2}final merge before: 1 completed, median 4 h$/m);
  assert.match(text.stdout, /^incomplete \(no completion duration\): 1 parents, 2 of 3 slices merged$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json|2026-/);
});

test("contrast: a span across the release day, a replayed merge and two repositories give exact totals", () => {
  const r = sliceSpan({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [
          slice(1, 1, 22, 10, 2),
          slice(2, 2, 4, 10, 2),
          // A replay of slice 1 later on day two moves nothing.
          { ...slice(1, 2, 9, 10, 2), replayed: true },
          // Merged twice: counted at the earliest merge.
          slice(3, 1, 1, 30, 2),
          slice(3, 1, 8, 30, 2),
          slice(4, 1, 3, 30, 2),
        ],
      },
      // Same parent number in another repository is a different parent.
      { name: "b", observed: BOTH, records: [slice(1, 2, 1, 10, 1), slice(2, 2, 10, 40, 4)] },
    ],
  });
  assert.equal(r.parents, 4);
  assert.deepEqual(r.completed, { count: 3, medianHours: 2, meanHours: 2.667, minHours: 0, maxHours: 6, spansHours: [0, 2, 6] });
  assert.deepEqual(r.byFinalMergeWindow.before, { count: 1, medianHours: 2, meanHours: 2, minHours: 2, maxHours: 2 });
  assert.deepEqual(r.byFinalMergeWindow.after, { count: 2, medianHours: 3, meanHours: 3, minHours: 0, maxHours: 6 });
  assert.deepEqual(r.incomplete, { parents: 1, mergedSlices: 1, requiredSlices: 4 });
});

test("empty input is not a success: no completed parent exits 1 and says no span was measured", () => {
  const dir = tmp("onrails-lean-slice-span-");
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "partial.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: [slice(1, 1, 1, 10, 3)] }] }));
  for (const file of ["empty.json", "partial.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.completed.count, 0);
    assert.equal(out.completed.medianHours, null);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^completed span: no parent completed; no span measured$/m);
  }
  assert.deepEqual(sliceSpan({ windows: WINDOWS, repositories: [] }).incomplete, { parents: 0, mergedSlices: 0, requiredSlices: 0 });
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-span-");
  const repo = (records) => JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records }] });
  put(dir, "clash.json", repo([slice(1, 1, 1, 10, 3), slice(2, 1, 2, 10, 4)]));
  put(dir, "half.json", repo([{ kind: "merged", number: 1, at: at(1, 1), parent: 10 }]));
  put(dir, "extra.json", repo([slice(1, 1, 1, 10, 1), slice(2, 1, 2, 10, 1)]));
  put(dir, "bad.json", "{ not json");
  const clash = run(join(dir, "clash.json"));
  assert.equal(clash.status, 2);
  assert.match(clash.stderr, /records\[1\]\.slices: the parent has another slice count/);
  const half = run(join(dir, "half.json"));
  assert.equal(half.status, 2);
  assert.match(half.stderr, /records\[0\]\.slices: expected a positive integer with parent/);
  const extra = run(join(dir, "extra.json"));
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /records\[1\]: the parent has more merged slice PRs than its slice count/);
  assert.doesNotMatch(clash.stderr + half.stderr + extra.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});
