// Tests for scripts/lean/repository-input.mjs (#3010 slice 3): merged and fix-round record lists joined into one
// compare-windows repository entry. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { repositoryInput, format } from "../../scripts/lean/repository-input.mjs";
import { compareWindows } from "../../scripts/lean/compare-windows.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/repository-input.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
// The same three events in both cases: #7 merged on the before day after one completed fix round, #8 merged on the
// after day. The first and last events are 29 hours apart; neither case's span is derived from them.
const MERGED = [
  { kind: "merged", number: 7, at: "2026-12-01T10:00:00Z" },
  { kind: "merged", number: 8, at: "2026-12-02T15:00:00Z" },
];
const ROUNDS = [{ kind: "fix-round", number: 7, round: "a", status: "completed", at: "2026-12-01T09:00:00Z" }];
const FULL = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const PART = { start: "2026-12-01T08:00:00Z", end: "2026-12-02T20:00:00Z" };
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12190903-1: a fully observed quiet day keeps its whole span and measures complete", () => {
  const r = repositoryInput({ repository: "r", observed: FULL, merged: MERGED, fixRounds: ROUNDS });
  assert.deepEqual(r.repository, { name: "r", observed: FULL, records: [...MERGED, ...ROUNDS] });
  assert.deepEqual(r.counts, { mergedRecords: 2, mergedPrs: 2, fixRoundRecords: 1, observedHours: 48 });
  assert.deepEqual(r.missing, []);
  assert.equal(r.complete, true);
  const m = compareWindows({ windows: WINDOWS, repositories: [r.repository] });
  assert.deepEqual(m, {
    before: { merges: 1, fixRounds: 1, mergesPerHour: 0.042, fixRoundsPerMergedPr: 1, coverage: { repositories: 1, missing: 0, complete: true } },
    after: { merges: 1, fixRounds: 0, mergesPerHour: 0.042, fixRoundsPerMergedPr: 0, coverage: { repositories: 1, missing: 0, complete: true } },
    difference: { merges: 0, mergesPerHour: 0, fixRoundsPerMergedPr: -1, complete: true },
  });
  // Same answer as the same entry written by hand.
  assert.deepEqual(m, compareWindows({ windows: WINDOWS, repositories: [{ name: "r", observed: FULL, records: [...ROUNDS, ...MERGED] }] }));
});

test("AC-12190903-1: a partly observed day with the same event count keeps its short span and is reported as missing coverage", () => {
  const r = repositoryInput({ repository: "r", observed: PART, merged: MERGED, fixRounds: ROUNDS });
  assert.deepEqual(r.repository, { name: "r", observed: PART, records: [...MERGED, ...ROUNDS] });
  assert.deepEqual(r.counts, { mergedRecords: 2, mergedPrs: 2, fixRoundRecords: 1, observedHours: 36 });
  assert.equal(r.complete, true);
  const m = compareWindows({ windows: WINDOWS, repositories: [r.repository] });
  // Same counts as the quiet day, but neither window is covered, so the difference is not a full measurement.
  assert.deepEqual(m, {
    before: { merges: 1, fixRounds: 1, mergesPerHour: 0.042, fixRoundsPerMergedPr: 1, coverage: { repositories: 1, missing: 1, complete: false } },
    after: { merges: 1, fixRounds: 0, mergesPerHour: 0.042, fixRoundsPerMergedPr: 0, coverage: { repositories: 1, missing: 1, complete: false } },
    difference: { merges: 0, mergesPerHour: 0, fixRoundsPerMergedPr: -1, complete: false },
  });
});

test("AC-12190903-1: the CLI worked example prints counts only, and --json gives the entry; saved output objects are accepted", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "input.json", JSON.stringify({ repository: "example-owner/example-repo", observed: FULL, merged: { records: MERGED }, fixRounds: { records: ROUNDS } }));
  const text = run(join(dir, "input.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "merged records: 2 (2 pull requests)",
    "fix-round records: 1",
    "observed: 48 hours, as supplied",
    "evidence: complete (one repository entry)",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /example-owner|example-repo|2026-/);
  const json = run("--json", join(dir, "input.json"));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).repository, { name: "example-owner/example-repo", observed: FULL, records: [...MERGED, ...ROUNDS] });
});

test("AC-12190903-2: an absent list, span or repository key is named and no entry is emitted", () => {
  const noRounds = repositoryInput({ repository: "r", observed: FULL, merged: MERGED });
  assert.equal(noRounds.repository, null);
  assert.deepEqual(noRounds.missing, [{ field: "fixRounds", reason: "absent: no saved fix-round records supplied" }]);
  assert.deepEqual(noRounds.counts, { mergedRecords: 2, mergedPrs: 2, fixRoundRecords: null, observedHours: 48 });
  assert.equal(noRounds.complete, false);
  const none = repositoryInput({});
  assert.deepEqual(none.missing.map((m) => m.field), ["repository", "observed", "merged", "fixRounds"]);
  assert.equal(none.repository, null);
  assert.match(format(noRounds), /^fix-round records: missing$/m);
  assert.match(format(noRounds), /^evidence: MISSING for 1 input\(s\); no repository entry is emitted$/m);
  // An empty list is a saved observation of no events, not missing evidence.
  const quiet = repositoryInput({ repository: "r", observed: FULL, merged: [], fixRounds: [] });
  assert.equal(quiet.complete, true);
  assert.deepEqual(quiet.repository, { name: "r", observed: FULL, records: [] });
  // The CLI still prints, and exits 1 so a pipeline can't take it for a full measurement.
  const dir = tmp("onrails-lean-");
  put(dir, "gap.json", JSON.stringify({ repository: "r", merged: MERGED, fixRounds: ROUNDS }));
  const r = run(join(dir, "gap.json"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /missing observed: absent: the observation span was not supplied/);
});

test("bad input is refused with exit 2, naming the field and never its value", () => {
  const base = { repository: "r", observed: FULL, merged: MERGED, fixRounds: ROUNDS };
  assert.throws(() => repositoryInput({ ...base, merged: ROUNDS }), /merged\[0\]\.kind: expected merged in this list/);
  assert.throws(() => repositoryInput({ ...base, fixRounds: [{ ...ROUNDS[0], round: "" }] }), /fixRounds\[0\]\.round: expected an id/);
  assert.throws(() => repositoryInput({ ...base, merged: [{ ...MERGED[0], at: "2026-12-01T10:00:00+01:00" }] }), /merged\[0\]\.at: expected an ISO UTC/);
  assert.throws(() => repositoryInput({ ...base, observed: { start: FULL.end, end: FULL.start } }), /observed\.end: must be after observed\.start/);
  assert.throws(() => repositoryInput({ ...base, repository: "" }), /repository: expected a non-empty key/);
  const dir = tmp("onrails-lean-");
  put(dir, "bad.json", "{ not json");
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^repository-input: input is not valid JSON/);
  assert.equal(run().status, 2);
});
