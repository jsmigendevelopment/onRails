// Tests for scripts/lean/slice-delivery.mjs (#3099 slice 3): partial progress apart from completion of a sliced change.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { sliceDelivery } from "../../scripts/lean/slice-delivery.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-delivery.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const D1 = WINDOWS.before.start;
const D2 = WINDOWS.after.start;

const at = (day, hour) => `${day.slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00Z`;
const slice = (day, number, hour, parent, slices) => ({ kind: "merged", number, at: at(day, hour), parent, slices });

/** AC-12-3 example: a two-slice parent with one slice an hour before the release instant and one an hour after it. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [{ name: "private-repo-a", observed: BOTH, records: [slice(D1, 1, 23, 10, 2), slice(D2, 2, 1, 10, 2)] }],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12-3: slices on both sides of the release keep both daily PR counts; the parent completes on day two only", () => {
  const dir = tmp("onrails-lean-slice-delivery-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.equal(r.windows.before.merges, 1);
  assert.equal(r.windows.after.merges, 1);
  assert.deepEqual(r.days.before, { merges: 1, slicePrs: 1, ordinaryPrs: 0, completedParents: 0, inProgressAtEnd: 1 });
  assert.deepEqual(r.days.after, { merges: 1, slicePrs: 1, ordinaryPrs: 0, completedParents: 1, inProgressAtEnd: 0 });
  assert.deepEqual(r.parents, { total: 1, complete: 1, incomplete: 0 });

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ {2}before: merged PRs 1 \(slice 1, ordinary 0\); parents completed 0; parents in progress at the end 1$/m);
  assert.match(text.stdout, /^ {2}after: merged PRs 1 \(slice 1, ordinary 0\); parents completed 1; parents in progress at the end 0$/m);
  assert.match(text.stdout, /^parents by the end of after: 1 complete, 0 incomplete, of 1$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json/);
});

test("contrast: a parent missing a slice stays incomplete apart, beside one that completes on day one", () => {
  const r = sliceDelivery({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [
          slice(D1, 1, 1, 10, 2),
          slice(D1, 2, 2, 10, 2),
          slice(D1, 3, 3, 11, 3),
          slice(D2, 4, 3, 11, 3),
          { kind: "merged", number: 9, at: at(D2, 5) },
          // A replayed merge of the missing third slice counts for nothing.
          { ...slice(D2, 5, 6, 11, 3), replayed: true },
        ],
      },
    ],
  });
  assert.deepEqual(r.days.before, { merges: 3, slicePrs: 3, ordinaryPrs: 0, completedParents: 1, inProgressAtEnd: 1 });
  assert.deepEqual(r.days.after, { merges: 2, slicePrs: 1, ordinaryPrs: 1, completedParents: 0, inProgressAtEnd: 1 });
  assert.deepEqual(r.parents, { total: 2, complete: 1, incomplete: 1 });
});

test("empty input is not a success: no slice PR exits 1 and says nothing was measured", () => {
  const dir = tmp("onrails-lean-slice-delivery-");
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "ordinary.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: [{ kind: "merged", number: 1, at: at(D1, 1) }] }] }));
  for (const file of ["empty.json", "ordinary.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(JSON.parse(r.stdout).measured, false);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^nothing measured: no slice PR merged in either window$/m);
  }
  assert.deepEqual(sliceDelivery({ windows: WINDOWS, repositories: [] }).parents, { total: 0, complete: 0, incomplete: 0 });
});

test("a final slice after day two leaves the parent incomplete at the end of both days", () => {
  const dayThree = WINDOWS.after.end;
  const r = sliceDelivery({
    windows: WINDOWS,
    repositories: [{
      name: "a",
      observed: { start: BOTH.start, end: "2026-12-04T00:00:00Z" },
      records: [slice(D1, 1, 2, 10, 2), slice(dayThree, 2, 2, 10, 2)],
    }],
  });
  assert.deepEqual(r.days.before, { merges: 1, slicePrs: 1, ordinaryPrs: 0, completedParents: 0, inProgressAtEnd: 1 });
  assert.deepEqual(r.days.after, { merges: 0, slicePrs: 0, ordinaryPrs: 0, completedParents: 0, inProgressAtEnd: 1 });
  assert.deepEqual(r.parents, { total: 1, complete: 0, incomplete: 1 });
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-delivery-");
  put(dir, "extra.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records: [slice(D1, 1, 1, 10, 1), slice(D1, 2, 2, 10, 1)] }] }));
  put(dir, "bad.json", "{ not json");
  const extra = run(join(dir, "extra.json"));
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /repositories\[0\]: a parent has more merged slice PRs than its slice count/);
  assert.doesNotMatch(extra.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});

test("inconsistent or incomplete slice metadata exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-delivery-");
  const repo = (records) => JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records }] });
  put(dir, "clash.json", repo([slice(D1, 1, 1, 10, 2), slice(D2, 2, 1, 10, 3)]));
  put(dir, "half.json", repo([{ kind: "merged", number: 1, at: at(D1, 1), parent: 10 }]));
  const clash = run(join(dir, "clash.json"));
  assert.equal(clash.status, 2);
  assert.match(clash.stderr, /records\[1\]\.slices: the parent has another slice count/);
  const half = run(join(dir, "half.json"));
  assert.equal(half.status, 2);
  assert.match(half.stderr, /records\[0\]\.slices: expected a positive integer with parent/);
  assert.doesNotMatch(clash.stderr + half.stderr, /private-repo|\.json|2026-/);
});
