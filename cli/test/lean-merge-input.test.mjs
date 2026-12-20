// Tests for scripts/lean/merge-input.mjs (#3010 slice 1): saved REST pull exports into compare-windows merged records.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { mergeInput, format } from "../../scripts/lean/merge-input.mjs";
import { compareWindows } from "../../scripts/lean/compare-windows.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/merge-input.mjs", import.meta.url));
const REPO = "example-owner/example-repo";
const pull = (number, state, merged_at, extra = {}) => ({ number, state, merged_at, base: { repo: { full_name: REPO } }, ...extra });
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const OBSERVED = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
// Two saved exports of the same repository: #7 merged in both (the second export saw a later, re-recorded merge time),
// #8 closed without merge, #9 still open, #11 open in the first export and merged before the second.
const EXPORTS = [
  [pull(7, "closed", "2026-12-01T10:00:00Z"), pull(8, "closed", null), pull(9, "open", null), pull(11, "open", null)],
  [pull(7, "closed", "2026-12-01T10:30:00Z"), pull(8, "closed", null), pull(9, "open", null), pull(11, "closed", "2026-12-02T04:00:00Z")],
];

test("AC-12190901-1: a merged PR repeated across exports counts once at its earliest merge; closed and open PRs are left out", () => {
  const r = mergeInput({ repository: REPO, pulls: EXPORTS });
  assert.deepEqual(r.records, [
    { kind: "merged", number: 7, at: "2026-12-01T10:00:00Z" },
    { kind: "merged", number: 11, at: "2026-12-02T04:00:00Z" },
  ]);
  assert.deepEqual(r.pulls, { saved: 8, merged: 2, duplicates: 1, open: 1, closedUnmerged: 1 });
  assert.deepEqual(r.missing, []);
  assert.equal(r.complete, true);
  // The records feed the existing measurement unchanged: #7 before, #11 after; #8 and #9 nowhere.
  const m = compareWindows({ windows: WINDOWS, repositories: [{ name: "r", observed: OBSERVED, records: r.records }] });
  assert.equal(m.before.merges, 1);
  assert.equal(m.after.merges, 1);
  assert.equal(m.before.mergesPerHour, 0.042);
  assert.equal(m.difference.merges, 0);
  assert.equal(m.difference.complete, true);
  // Same answer as the same merges entered by hand, duplicates included.
  const byHand = compareWindows({ windows: WINDOWS, repositories: [{ name: "r", observed: OBSERVED, records: [
    { kind: "merged", number: 7, at: "2026-12-01T10:30:00Z" },
    { kind: "merged", number: 7, at: "2026-12-01T10:00:00Z" },
    { kind: "merged", number: 11, at: "2026-12-02T04:00:00Z" },
  ] }] });
  assert.deepEqual(m, byHand);
});

test("AC-12190901-1: the CLI worked example prints counts only, and --json gives the records", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "export.json", JSON.stringify({ repository: REPO, pulls: EXPORTS }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const text = run(join(dir, "export.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "saved pull request rows: 8",
    "  merged: 2 (1 repeated observations collapsed to the earliest merge)",
    "  left out: 1 open, 1 closed without merge",
    "evidence: complete",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /example-owner|example-repo|2026-/);
  const json = run("--json", join(dir, "export.json"));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).records.map((x) => x.number), [7, 11]);
});

test("AC-12190901-2: a missing export or a missing observation is named, not counted as zero merges", () => {
  // No export at all: nothing is invented.
  const none = mergeInput({ repository: REPO });
  assert.deepEqual(none.records, []);
  assert.deepEqual(none.missing, [{ field: "pulls", reason: "no saved pull request export supplied" }]);
  assert.equal(none.complete, false);
  // A closed pull whose merged_at field is absent (not null), and a pull with no number: both named by path.
  const gaps = mergeInput({ repository: REPO, pulls: [pull(7, "closed", "2026-12-01T10:00:00Z"), { number: 12, state: "closed" }, { state: "closed", merged_at: "2026-12-01T11:00:00Z" }] });
  assert.deepEqual(gaps.records, [{ kind: "merged", number: 7, at: "2026-12-01T10:00:00Z" }]);
  assert.deepEqual(gaps.missing, [
    { field: "pulls[1].merged_at", reason: "absent: cannot tell a merge from an unmerged pull request" },
    { field: "pulls[2].number", reason: "absent: the pull request cannot be identified" },
  ]);
  assert.equal(gaps.complete, false);
  assert.deepEqual(gaps.pulls, { saved: 3, merged: 1, duplicates: 0, open: 0, closedUnmerged: 0 });
  const text = format(gaps);
  assert.match(text, /^evidence: MISSING for 2 observation\(s\)/m);
  assert.match(text, /^ {2}missing pulls\[1\]\.merged_at: absent/m);
  // The CLI still prints, and exits 1 so a pipeline can't take it for a full measurement.
  const dir = tmp("onrails-lean-");
  put(dir, "none.json", JSON.stringify({ repository: REPO }));
  const r = spawnSync(process.execPath, [SCRIPT, join(dir, "none.json")], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /missing pulls: no saved pull request export supplied/);
});

test("bad input is refused with exit 2, naming the field and never its value", () => {
  assert.throws(() => mergeInput({ repository: REPO, pulls: [pull(7, "closed", "2026-12-01T10:00:00+01:00")] }), /pulls\[0\]\.merged_at: expected an ISO UTC/);
  assert.throws(() => mergeInput({ repository: REPO, pulls: [pull("7", "closed", null)] }), /pulls\[0\]\.number: expected a positive integer/);
  const other = { ...pull(8, "closed", null), base: { repo: { full_name: "someone/elsewhere" } } };
  assert.throws(() => mergeInput({ repository: REPO, pulls: [pull(7, "open", null), other] }), (error) => {
    assert.match(error.message, /^pulls\[1\]\.base\.repo\.full_name: another repository/);
    assert.doesNotMatch(error.message, /someone|elsewhere|example/);
    return true;
  });
  assert.throws(() => mergeInput({ pulls: [pull(7, "open", null), other] }), /another repository/);
  const dir = tmp("onrails-lean-");
  put(dir, "bad.json", "{ not json");
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^merge-input: input is not valid JSON/);
  assert.equal(run().status, 2);
});
