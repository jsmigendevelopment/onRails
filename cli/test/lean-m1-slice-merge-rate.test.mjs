// Tests for scripts/lean/slice-merge-rate.mjs (#3099 slice 1): sliced and whole-issue merge rates, kept apart.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { sliceMergeRate } from "../../scripts/lean/slice-merge-rate.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-merge-rate.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };

const at = (day, hour) => `${day.slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00Z`;
const slice = (day, number, hour, parent, slices) => ({ kind: "merged", number, at: at(day, hour), parent, slices });
const ordinary = (day, number, hour) => ({ kind: "merged", number, at: at(day, hour) });

/** AC-12-1 example: three slice PRs of one issue and one ordinary PR, all merged on day one. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [
        slice(WINDOWS.before.start, 1, 1, 10, 3),
        slice(WINDOWS.before.start, 2, 2, 10, 3),
        slice(WINDOWS.before.start, 3, 3, 10, 3),
        ordinary(WINDOWS.before.start, 4, 4),
      ],
    },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12-1: three slice merges and one ordinary merge reconcile to four PRs over 24 hours, with one parent shown apart", () => {
  const dir = tmp("onrails-lean-slice-merge-rate-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.equal(r.windows.before.merges, 4);
  assert.deepEqual(r.split.before, {
    merges: 4,
    slicePrs: 3,
    ordinaryPrs: 1,
    parents: 1,
    slicePrsPerHour: 0.125,
    ordinaryPrsPerHour: 0.042,
    reconciles: true,
  });
  assert.deepEqual(r.split.after, { merges: 0, slicePrs: 0, ordinaryPrs: 0, parents: 0, slicePrsPerHour: 0, ordinaryPrsPerHour: 0, reconciles: true });
  assert.equal(r.measured, true);

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^before: merges 4, merges\/hour 0\.167,/m);
  assert.match(text.stdout, /^ {2}before: slice PRs 3 \(0\.125\/hour\) from 1 parents; ordinary PRs 1 \(0\.042\/hour\); total 4 of 4 merges$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json/);
});

test("contrast: four ordinary PRs on day two, and slices of two parents on day one, each count apart", () => {
  const r = sliceMergeRate({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [
          slice(WINDOWS.before.start, 1, 1, 10, 2),
          slice(WINDOWS.before.start, 2, 2, 10, 2),
          slice(WINDOWS.before.start, 3, 3, 11, 2),
          ...[5, 6, 7, 8].map((n) => ordinary(WINDOWS.after.start, n, n)),
          // A replayed merge and a second merge of the same PR count for nothing.
          { ...ordinary(WINDOWS.after.start, 9, 9), replayed: true },
          ordinary(WINDOWS.after.start, 8, 12),
        ],
      },
      // Two repositories may reuse a parent number: they are different parents.
      { name: "b", observed: BOTH, records: [slice(WINDOWS.before.start, 1, 5, 10, 1)] },
    ],
  });
  assert.equal(r.split.before.slicePrs, 4);
  assert.equal(r.split.before.ordinaryPrs, 0);
  assert.equal(r.split.before.parents, 3);
  assert.equal(r.split.after.slicePrs, 0);
  assert.equal(r.split.after.ordinaryPrs, 4);
  assert.equal(r.split.after.merges, r.windows.after.merges);
});

test("empty input is not a success: no merged PR exits 1 and says nothing was measured", () => {
  const dir = tmp("onrails-lean-slice-merge-rate-");
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "outside.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: [ordinary("2026-12-05T00:00:00Z", 1, 1)] }] }));
  for (const file of ["empty.json", "outside.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(JSON.parse(r.stdout).measured, false);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^nothing measured: no merged PR in either window$/m);
  }
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-merge-rate-");
  put(dir, "half.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records: [{ kind: "merged", number: 1, at: at(WINDOWS.before.start, 1), slices: 2 }] }] }));
  put(dir, "bad.json", "{ not json");
  const half = run(join(dir, "half.json"));
  assert.equal(half.status, 2);
  assert.match(half.stderr, /records\[0\]\.parent: expected a positive integer with slices/);
  assert.doesNotMatch(half.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});
