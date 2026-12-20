// Tests for scripts/lean/slice-delivery.mjs (#3099 slice 3): partial progress versus completion of a sliced change.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { sliceDelivery } from "../../scripts/lean/slice-delivery.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-delivery.mjs", import.meta.url));
// The release instant is 2026-12-02T00:00:00Z: "before" ends and "after" starts there.
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const DAY_TWO = { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const DAY1 = "2026-12-01";
const DAY2 = "2026-12-02";

const at = (day, hour) => `${day}T${String(hour).padStart(2, "0")}:00:00Z`;
const slice = (day, hour, number, parent, slices) => ({ kind: "merged", number, at: at(day, hour), parent, slices });
const ordinary = (day, hour, number) => ({ kind: "merged", number, at: at(day, hour) });

/** AC-12-3 example: two required slices on opposite sides of the release, plus a parent still missing a slice. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [
        slice(DAY1, 23, 1, 10, 2),
        slice(DAY2, 1, 2, 10, 2),
        slice(DAY2, 5, 3, 20, 2),
        // A replay of the first slice moves nothing.
        { ...slice(DAY2, 9, 1, 10, 2), replayed: true },
      ],
    },
    // Covers day two only: unmeasured, so its finished parent never counts.
    { name: "private-repo-b", observed: DAY_TWO, records: [slice(DAY2, 1, 1, 30, 1)] },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12-3: slices across the release keep both daily PR counts; the parent completes on day two only", () => {
  const dir = tmp("onrails-lean-slice-delivery-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.equal(r.matchedDays.matched.repositories, 1);
  assert.equal(r.matchedDays.matched.of, 2);
  assert.equal(r.parents, 2);
  assert.deepEqual(r.days, {
    before: { prs: 1, slicePrs: 1, ordinaryPrs: 0, parents: 1, completed: 0, partial: 1 },
    after: { prs: 2, slicePrs: 2, ordinaryPrs: 0, parents: 2, completed: 1, partial: 1 },
  });
  assert.deepEqual(r.incomplete, { parents: 1, mergedSlices: 1, requiredSlices: 2 });
  // Daily PR counts reconcile to the unfiltered matched-days merges; every parent completes once or stays incomplete.
  for (const n of ["before", "after"]) assert.equal(r.days[n].prs, r.matchedDays.matched[n].merges);
  assert.equal(r.days.before.completed + r.days.after.completed + r.incomplete.parents, r.parents);

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^matched comparison: 1 of 2 repositories cover both days$/m);
  assert.match(text.stdout, /^slice delivery \(matched repositories; 2 parents with a slice merge\):$/m);
  assert.match(text.stdout, /^ {2}before: PRs 1 \(slice 1, ordinary 0\); parents 1: completed 0, partial 1$/m);
  assert.match(text.stdout, /^ {2}after: PRs 2 \(slice 2, ordinary 0\); parents 2: completed 1, partial 1$/m);
  assert.match(text.stdout, /^incomplete parents: 1 \(1 of 2 required slices merged\)$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json/);
});

test("contrast: both slices on day one complete the parent there, with nothing partial or incomplete", () => {
  const r = sliceDelivery({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [slice(DAY1, 3, 1, 10, 2), slice(DAY1, 4, 2, 10, 2), ordinary(DAY2, 6, 3)],
      },
    ],
  });
  assert.equal(r.parents, 1);
  assert.deepEqual(r.days, {
    before: { prs: 2, slicePrs: 2, ordinaryPrs: 0, parents: 1, completed: 1, partial: 0 },
    after: { prs: 1, slicePrs: 0, ordinaryPrs: 1, parents: 0, completed: 0, partial: 0 },
  });
  assert.deepEqual(r.incomplete, { parents: 0, mergedSlices: 0, requiredSlices: 0 });
});

test("a final slice after day two leaves the parent incomplete, counting only slices merged by then", () => {
  const r = sliceDelivery({
    windows: WINDOWS,
    repositories: [
      { name: "a", observed: { start: BOTH.start, end: "2026-12-04T00:00:00Z" }, records: [slice(DAY1, 2, 1, 10, 2), slice("2026-12-03", 2, 2, 10, 2)] },
    ],
  });
  assert.deepEqual(r.days.before, { prs: 1, slicePrs: 1, ordinaryPrs: 0, parents: 1, completed: 0, partial: 1 });
  assert.deepEqual(r.days.after, { prs: 0, slicePrs: 0, ordinaryPrs: 0, parents: 0, completed: 0, partial: 0 });
  assert.deepEqual(r.incomplete, { parents: 1, mergedSlices: 1, requiredSlices: 2 });
});

test("empty input is not a success: no slice PR exits 1 and says nothing was measured", () => {
  const dir = tmp("onrails-lean-slice-delivery-");
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "ordinary.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: [ordinary(DAY1, 1, 1)] }] }));
  for (const file of ["empty.json", "ordinary.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(JSON.parse(r.stdout).parents, 0);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^slice delivery: no slice PR merged on either day; nothing to measure$/m);
  }
  assert.deepEqual(sliceDelivery({ windows: WINDOWS, repositories: [] }).incomplete, { parents: 0, mergedSlices: 0, requiredSlices: 0 });
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-delivery-");
  const repo = (records) => JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records }] });
  put(dir, "clash.json", repo([slice(DAY1, 1, 1, 10, 2), slice(DAY2, 1, 2, 10, 3)]));
  put(dir, "half.json", repo([{ kind: "merged", number: 1, at: at(DAY1, 1), parent: 10 }]));
  put(dir, "extra.json", repo([slice(DAY1, 1, 1, 10, 1), slice(DAY2, 1, 2, 10, 1)]));
  put(dir, "bad.json", "{ not json");
  const clash = run(join(dir, "clash.json"));
  assert.equal(clash.status, 2);
  assert.match(clash.stderr, /records\[1\]\.slices: the parent has another slice count/);
  const half = run(join(dir, "half.json"));
  assert.equal(half.status, 2);
  assert.match(half.stderr, /records\[0\]\.slices: expected a positive integer with parent/);
  const extra = run(join(dir, "extra.json"));
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /repositories\[0\]: a parent has more merged slice PRs than its slice count/);
  assert.doesNotMatch(clash.stderr + half.stderr + extra.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});
