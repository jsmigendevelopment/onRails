// Tests for scripts/lean/slice-rounds.mjs (#3099 slice 2): fix rounds per merged slice. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { sliceRounds } from "../../scripts/lean/slice-rounds.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-rounds.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };

const at = (day, hour) => `${day.slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00Z`;
const slice = (day, number, hour, parent, slices) => ({ kind: "merged", number, at: at(day, hour), parent, slices });
const round = (day, number, hour, id = "r1", extra = {}) => ({ kind: "fix-round", number, round: id, status: "completed", at: at(day, hour), ...extra });
const D1 = WINDOWS.before.start;

/** AC-12-2 example: two sibling slice PRs, each with one completed round "r1", plus a replay of the first PR's round. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [
        round(D1, 1, 1),
        round(D1, 2, 2),
        slice(D1, 1, 3, 10, 2),
        slice(D1, 2, 4, 10, 2),
        // The replay: the same round reported again, once marked replayed and once as a plain duplicate.
        round(D1, 1, 5, "r1", { replayed: true }),
        round(D1, 1, 6),
      ],
    },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12-2: sibling rounds with the same round id both count, and a replay still leaves one round per merged slice", () => {
  const dir = tmp("onrails-lean-slice-rounds-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  const json = run("--json", join(dir, "example.json"));
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.deepEqual(r.split.before, {
    slices: { merged: 2, fixRounds: 2, fixRoundsPerMerged: 1, parents: 1 },
    ordinary: { merged: 0, fixRounds: 0, fixRoundsPerMerged: null },
    reconciles: true,
  });
  assert.equal(r.windows.before.fixRounds, 2);
  assert.equal(r.measured, true);

  const text = run(join(dir, "example.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ {2}before: merged slices 2 from 1 parents, fix rounds 2, per merged slice 1; ordinary PRs 0, fix rounds 0, per PR undefined \(none merged\)$/m);
  assert.doesNotMatch(text.stdout + json.stdout, /private-repo|example\.json/);
});

test("contrast: rounds split by PR kind, a round on an unmerged slice counts nowhere", () => {
  const r = sliceRounds({
    windows: WINDOWS,
    repositories: [
      {
        name: "a",
        observed: BOTH,
        records: [
          round(D1, 1, 1, "r1"),
          round(D1, 1, 2, "r2"),
          round(D1, 1, 3, "r3"),
          slice(D1, 1, 4, 10, 3),
          round(D1, 2, 1, "r1"),
          slice(D1, 2, 5, 10, 3),
          // Slice 3 of the parent never merged: its round belongs to no merged PR.
          round(D1, 3, 1, "r1"),
          { kind: "merged", number: 7, at: at(D1, 8) },
          round(D1, 7, 7, "r1"),
          round(WINDOWS.after.start, 7, 1, "r2"),
        ],
      },
    ],
  });
  assert.deepEqual(r.split.before.slices, { merged: 2, fixRounds: 4, fixRoundsPerMerged: 2, parents: 1 });
  assert.deepEqual(r.split.before.ordinary, { merged: 1, fixRounds: 2, fixRoundsPerMerged: 2 });
  assert.equal(r.split.before.reconciles, true);
  assert.equal(r.windows.before.fixRounds, 6);
});

test("empty input is not a success: no merged slice exits 1 and says nothing was measured", () => {
  const dir = tmp("onrails-lean-slice-rounds-");
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "ordinary.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "a", observed: BOTH, records: [{ kind: "merged", number: 1, at: at(D1, 1) }, round(D1, 1, 1)] }] }));
  for (const file of ["empty.json", "ordinary.json"]) {
    const r = run("--json", join(dir, file));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(JSON.parse(r.stdout).measured, false);
    const text = run(join(dir, file));
    assert.equal(text.status, 1);
    assert.match(text.stdout, /^nothing measured: no merged slice PR in either window$/m);
  }
});

test("bad input exits 2 without naming values", () => {
  const dir = tmp("onrails-lean-slice-rounds-");
  put(dir, "noround.json", JSON.stringify({ windows: WINDOWS, repositories: [{ name: "private-repo-a", observed: BOTH, records: [{ kind: "fix-round", number: 1, status: "completed", at: at(D1, 1) }] }] }));
  put(dir, "bad.json", "{ not json");
  const noround = run(join(dir, "noround.json"));
  assert.equal(noround.status, 2);
  assert.match(noround.stderr, /records\[0\]\.round: expected an id/);
  assert.doesNotMatch(noround.stderr, /private-repo|\.json|2026-/);
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});
