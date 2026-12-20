// Tests for scripts/lean/slice-merge-rate.mjs (#3099 slice 1): sliced and whole-issue merge rates on the release days.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { sliceMergeRate } from "../../scripts/lean/slice-merge-rate.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-merge-rate.mjs", import.meta.url));
const RELEASE = "2026-12-02T00:00:00Z";
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };

const at = (day, hour) => `2026-12-0${day}T${String(hour).padStart(2, "0")}:00:00Z`;
const slice = (number, parent, day, hour) => ({ kind: "merged", number, at: at(day, hour), parent, slices: 3 });
const ordinary = (number, day, hour) => ({ kind: "merged", number, at: at(day, hour) });

/** AC-12-1 example: three slice PRs for one issue and one ordinary PR, all on the day after the release. */
const EXAMPLE = {
  release: RELEASE,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [slice(11, 3099, 2, 1), slice(12, 3099, 2, 2), slice(13, 3099, 2, 5), ordinary(14, 2, 9)],
    },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12-1: three slice merges and one ordinary merge reconcile to four PRs over 24 hours, one distinct parent", () => {
  const dir = tmp("onrails-lean-slice-merge-rate-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.equal(r.hours, 24);
  assert.deepEqual(r.after, {
    prs: 4,
    slicePrs: 3,
    ordinaryPrs: 1,
    parents: 1,
    slicePrsPerHour: 0.125,
    ordinaryPrsPerHour: 0.042,
    parentsPerHour: 0.042,
  });
  assert.equal(r.before.prs, 0);
  assert.deepEqual(r.total, { prs: 4, slicePrs: 3, ordinaryPrs: 1, parents: 1 });
  // The split reconciles to the unchanged release-days merges on each day.
  assert.equal(r.releaseDays.after.merges, 4);
  assert.equal(r.releaseDays.total.merges, 4);
  for (const n of ["before", "after"]) assert.equal(r[n].slicePrs + r[n].ordinaryPrs, r.releaseDays[n].merges);

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^after: merges 4, merges\/hour 0\.167,/m);
  assert.match(text.stdout, /^total \(both days\): merges 4$/m);
  assert.match(
    text.stdout,
    /^after split: 4 PRs over 24 hours = 3 slice PRs \(0\.125\/hour\) \+ 1 ordinary PRs \(0\.042\/hour\); distinct parents 1$/m,
  );
  assert.match(text.stdout, /^total split \(both days\): 4 PRs = 3 slice PRs \+ 1 ordinary PRs; distinct parents 1$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json|3099/);
});

test("contrast: four whole-issue PRs give the same PR count but no slice PRs and no parents", () => {
  const r = sliceMergeRate({
    release: RELEASE,
    repositories: [{ name: "a", observed: BOTH, records: [ordinary(1, 2, 1), ordinary(2, 2, 2), ordinary(3, 2, 5), ordinary(4, 2, 9)] }],
  });
  assert.equal(r.after.prs, 4);
  assert.equal(r.after.slicePrs, 0);
  assert.equal(r.after.ordinaryPrs, 4);
  assert.equal(r.after.parents, 0);
  assert.equal(r.releaseDays.after.merges, 4);
});

test("parents across days and repositories, earliest merge only, replays ignored", () => {
  const r = sliceMergeRate({
    release: RELEASE,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [
          slice(1, 10, 1, 3),
          slice(2, 10, 2, 3),
          slice(2, 10, 2, 8), // same PR again: counted once, at its earliest merge
          slice(3, 20, 2, 4),
          { ...slice(4, 30, 2, 6), replayed: true },
          ordinary(5, 1, 7),
        ],
      },
      // The same issue number in another repository is another parent.
      { name: "b", observed: BOTH, records: [slice(1, 10, 2, 1)] },
    ],
  });
  assert.deepEqual(
    { prs: r.before.prs, slicePrs: r.before.slicePrs, ordinaryPrs: r.before.ordinaryPrs, parents: r.before.parents },
    { prs: 2, slicePrs: 1, ordinaryPrs: 1, parents: 1 },
  );
  assert.deepEqual(
    { prs: r.after.prs, slicePrs: r.after.slicePrs, ordinaryPrs: r.after.ordinaryPrs, parents: r.after.parents },
    { prs: 3, slicePrs: 3, ordinaryPrs: 0, parents: 3 },
  );
  assert.deepEqual(r.total, { prs: 5, slicePrs: 4, ordinaryPrs: 1, parents: 3 });
  for (const n of ["before", "after"]) assert.equal(r[n].prs, r.releaseDays[n].merges);
});

test("empty input is not a success: no merged PR exits 1 and says nothing was measured", () => {
  const dir = tmp("onrails-lean-slice-merge-rate-");
  put(dir, "empty.json", JSON.stringify({ release: RELEASE, repositories: [] }));
  put(dir, "none.json", JSON.stringify({ release: RELEASE, repositories: [{ name: "a", observed: BOTH, records: [] }] }));
  for (const file of ["empty.json", "none.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.measured, false);
    assert.equal(out.total.prs, 0);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^not measured: no merged PR on either day$/m);
  }
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-merge-rate-");
  const repo = (records) => JSON.stringify({ release: RELEASE, repositories: [{ name: "private-repo-a", observed: BOTH, records }] });
  put(dir, "clash.json", repo([slice(1, 10, 2, 1), slice(1, 11, 2, 2)]));
  put(dir, "parent.json", repo([{ ...ordinary(1, 2, 1), parent: "x" }]));
  put(dir, "windows.json", JSON.stringify({ ...EXAMPLE, windows: {} }));
  put(dir, "bad.json", "{ not json");
  const clash = run(join(dir, "clash.json"));
  assert.equal(clash.status, 2);
  assert.match(clash.stderr, /records\[1\]\.parent: the PR has another parent/);
  const parent = run(join(dir, "parent.json"));
  assert.equal(parent.status, 2);
  assert.match(parent.stderr, /records\[0\]\.parent: expected a positive integer/);
  assert.match(run(join(dir, "windows.json")).stderr, /windows: not accepted/);
  assert.doesNotMatch(clash.stderr + parent.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});
