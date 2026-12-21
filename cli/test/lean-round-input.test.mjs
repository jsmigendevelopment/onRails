// Tests for scripts/lean/round-input.mjs (#3010 slice 2): saved fix attempts into compare-windows fix-round records.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { roundInput, format } from "../../scripts/lean/round-input.mjs";
import { compareWindows } from "../../scripts/lean/compare-windows.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/round-input.mjs", import.meta.url));
const attempt = (number, round, outcome, completed_at, extra = {}) => ({ number, round, outcome, completed_at, ...extra });
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const OBSERVED = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
// #21 and #22 merge in "before", #23 and #24 in "after".
const MERGES = [
  { kind: "merged", number: 21, at: "2026-12-01T06:00:00Z" },
  { kind: "merged", number: 22, at: "2026-12-01T10:00:00Z" },
  { kind: "merged", number: 23, at: "2026-12-02T01:00:00Z" },
  { kind: "merged", number: 24, at: "2026-12-02T02:00:00Z" },
];
// Two saved lists of the same repository's fix attempts:
//   #21 r1 failed, then a retry of r1 finished;                       one round
//   #22 r1 finished, seen again (re-recorded later) in the second list; r2 finished: two rounds
//   #23 r1 refused at launch (never started); r2 only launched, though it carries a time: no round
//   #24 r1 finished the day before #24 merged:                         one round, counted for #24's merge
const LISTS = [
  [
    attempt(21, "r1", "failed", "2026-12-01T03:00:00Z"),
    attempt(21, "r1", "finished", "2026-12-01T04:00:00Z"),
    attempt(22, "r1", "finished", "2026-12-01T08:00:00Z"),
    attempt(23, "r1", "refused"),
    attempt(23, "r2", "started", "2026-12-01T23:30:00Z"),
  ],
  [
    attempt(22, "r1", "finished", "2026-12-01T08:05:00Z"),
    attempt(22, "r2", "finished", "2026-12-01T09:00:00Z"),
    attempt(24, "r1", "finished", "2026-12-01T23:00:00Z"),
  ],
];

test("AC-12190902-1: a retry, a repeated completion, a launch that never ran and a round before the merge day count as the existing measurement does", () => {
  const r = roundInput({ attempts: LISTS });
  assert.deepEqual(r.records, [
    { kind: "fix-round", number: 21, round: "r1", status: "completed", at: "2026-12-01T04:00:00Z" },
    { kind: "fix-round", number: 22, round: "r1", status: "completed", at: "2026-12-01T08:00:00Z" },
    { kind: "fix-round", number: 22, round: "r2", status: "completed", at: "2026-12-01T09:00:00Z" },
    { kind: "fix-round", number: 24, round: "r1", status: "completed", at: "2026-12-01T23:00:00Z" },
  ]);
  assert.deepEqual(r.attempts, { saved: 8, rounds: 4, duplicates: 1, unfinished: 1, launches: 2, replayed: 0 });
  assert.deepEqual(r.missing, []);
  assert.equal(r.complete, true);
  // The records feed the existing measurement unchanged. #24's round ran in "before" but counts for its "after" merge.
  const m = compareWindows({ windows: WINDOWS, repositories: [{ name: "r", observed: OBSERVED, records: [...MERGES, ...r.records] }] });
  assert.equal(m.before.merges, 2);
  assert.equal(m.before.fixRounds, 3);
  assert.equal(m.before.fixRoundsPerMergedPr, 1.5);
  assert.equal(m.after.merges, 2);
  assert.equal(m.after.fixRounds, 1);
  assert.equal(m.after.fixRoundsPerMergedPr, 0.5);
  assert.equal(m.difference.fixRoundsPerMergedPr, -1);
  assert.equal(m.difference.complete, true);
  // Same answer as the same attempts entered by hand as compare-windows records, repeats and non-completions included.
  const byHand = compareWindows({ windows: WINDOWS, repositories: [{ name: "r", observed: OBSERVED, records: [...MERGES,
    { kind: "fix-round", number: 21, round: "r1", status: "failed", at: "2026-12-01T03:00:00Z" },
    { kind: "fix-round", number: 21, round: "r1", status: "completed", at: "2026-12-01T04:00:00Z" },
    { kind: "fix-round", number: 22, round: "r1", status: "completed", at: "2026-12-01T08:00:00Z" },
    { kind: "fix-round", number: 22, round: "r1", status: "completed", at: "2026-12-01T08:05:00Z" },
    { kind: "fix-round", number: 22, round: "r2", status: "completed", at: "2026-12-01T09:00:00Z" },
    { kind: "fix-round", number: 23, round: "r2", status: "started", at: "2026-12-01T23:30:00Z" },
    { kind: "fix-round", number: 24, round: "r1", status: "completed", at: "2026-12-01T23:00:00Z" },
  ] }] });
  assert.deepEqual(m, byHand);
});

test("AC-12190902-1: the CLI worked example prints counts only, and --json gives the records", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "attempts.json", JSON.stringify({ attempts: LISTS }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const text = run(join(dir, "attempts.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "saved fix attempt rows: 8",
    "  completed rounds: 4 (1 repeated completions collapsed to the earliest)",
    "  left out: 1 unfinished, 2 launches with no completion, 0 replayed",
    "evidence: complete",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /r1|r2|2026-|#2\d/);
  const json = run("--json", join(dir, "attempts.json"));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).records.map((x) => `${x.number}/${x.round}`), ["21/r1", "22/r1", "22/r2", "24/r1"]);
});

test("AC-12190902-2: a missing list or a missing observation is named, not counted as zero rounds", () => {
  // No attempt list at all: nothing is invented.
  const none = roundInput({});
  assert.deepEqual(none.records, []);
  assert.deepEqual(none.missing, [{ field: "attempts", reason: "no saved fix attempt list supplied" }]);
  assert.equal(none.complete, false);
  // A finished round with no completion time, rows with no outcome, round or number, and an unknown outcome.
  const gaps = roundInput({ attempts: [
    attempt(21, "r1", "finished", "2026-12-01T04:00:00Z"),
    attempt(22, "r1", "finished"),
    { number: 23, round: "r1", completed_at: "2026-12-01T05:00:00Z" },
    { number: 24, outcome: "finished", completed_at: "2026-12-01T05:00:00Z" },
    { round: "r1", outcome: "finished", completed_at: "2026-12-01T05:00:00Z" },
    attempt(25, "r1", "ended", "2026-12-01T05:00:00Z"),
  ] });
  assert.deepEqual(gaps.records, [{ kind: "fix-round", number: 21, round: "r1", status: "completed", at: "2026-12-01T04:00:00Z" }]);
  assert.deepEqual(gaps.missing, [
    { field: "attempts[1].completed_at", reason: "absent: a completed round with no completion time" },
    { field: "attempts[2].outcome", reason: "absent: cannot tell a completed round from a launch" },
    { field: "attempts[3].round", reason: "absent: the round cannot be identified" },
    { field: "attempts[4].number", reason: "absent: the pull request cannot be identified" },
    { field: "attempts[5].outcome", reason: "not a known outcome: cannot tell whether the round completed" },
  ]);
  assert.equal(gaps.complete, false);
  assert.deepEqual(gaps.attempts, { saved: 6, rounds: 1, duplicates: 0, unfinished: 0, launches: 0, replayed: 0 });
  const text = format(gaps);
  assert.match(text, /^evidence: MISSING for 5 observation\(s\)/m);
  assert.match(text, /^ {2}missing attempts\[1\]\.completed_at: absent/m);
  // The CLI still prints, and exits 1 so a pipeline can't take it for a full measurement.
  const dir = tmp("onrails-lean-");
  put(dir, "none.json", JSON.stringify({}));
  const r = spawnSync(process.execPath, [SCRIPT, join(dir, "none.json")], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /missing attempts: no saved fix attempt list supplied/);
});

test("replayed rows count for nothing, and an integer round id becomes the compare-windows string id", () => {
  const r = roundInput({ attempts: [attempt(30, 1, "finished", "2026-12-01T01:00:00Z"), attempt(30, 2, "finished", "2026-12-01T02:00:00Z", { replayed: true })] });
  assert.deepEqual(r.records, [{ kind: "fix-round", number: 30, round: "1", status: "completed", at: "2026-12-01T01:00:00Z" }]);
  assert.equal(r.attempts.replayed, 1);
});

test("bad input is refused with exit 2, naming the field and never its value", () => {
  assert.throws(() => roundInput({ attempts: [attempt(21, "r1", "finished", "2026-12-01T04:00:00+01:00")] }), /attempts\[0\]\.completed_at: expected an ISO UTC/);
  assert.throws(() => roundInput({ attempts: [attempt("21", "r1", "finished", "2026-12-01T04:00:00Z")] }), /attempts\[0\]\.number: expected a positive integer/);
  assert.throws(() => roundInput({ attempts: [attempt(21, "", "finished", "2026-12-01T04:00:00Z")] }), /attempts\[0\]\.round: expected a round id/);
  assert.throws(() => roundInput({ attempts: [attempt(21, "r1", 1, "2026-12-01T04:00:00Z")] }), /attempts\[0\]\.outcome: expected a string/);
  assert.throws(() => roundInput({ attempts: "nope" }), (error) => {
    assert.equal(error.message, "attempts: expected a list");
    return true;
  });
  const dir = tmp("onrails-lean-");
  put(dir, "bad.json", "{ not json");
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^round-input: input is not valid JSON/);
  assert.equal(run().status, 2);
});
