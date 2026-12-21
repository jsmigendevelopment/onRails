// Tests for scripts/lean/matched-input.mjs (#3010 slice 4): the release-days input turned into the matched-days input
// around the release. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { matchedInput, format } from "../../scripts/lean/matched-input.mjs";
import { matchedDays } from "../../scripts/lean/matched-days.mjs";
import { releaseDays, releaseWindows } from "../../scripts/lean/release-days.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/matched-input.mjs", import.meta.url));
const MATCHED = fileURLToPath(new URL("../../scripts/lean/matched-days.mjs", import.meta.url));
const RELEASE = "2026-12-10T12:00:00Z";
const merged = (number, at) => ({ kind: "merged", number, at });
const round = (number, id, at) => ({ kind: "fix-round", number, round: id, status: "completed", at });

// One project observed across both days: #1 merges a minute before the release after one fix round, #2 exactly at it.
const FULL = {
  name: "private-repo-a",
  observed: { start: "2026-12-09T00:00:00Z", end: "2026-12-12T00:00:00Z" },
  records: [round(1, "r1", "2026-12-10T09:00:00Z"), merged(1, "2026-12-10T11:59:00Z"), merged(2, "2026-12-10T12:00:00Z")],
};
// One project that begins at the release: it reports one merge on the day after only.
const LATE = {
  name: "private-repo-b",
  observed: { start: RELEASE, end: "2026-12-12T00:00:00Z" },
  records: [merged(5, "2026-12-10T13:00:00Z")],
};
const EXAMPLE = { release: RELEASE, repositories: [FULL, LATE] };
const WINDOWS = {
  before: { start: "2026-12-09T12:00:00.000Z", end: "2026-12-10T12:00:00.000Z" },
  after: { start: "2026-12-10T12:00:00.000Z", end: "2026-12-11T12:00:00.000Z" },
};

const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-12190904-1: the adjacent release days come from release-days and every span and record passes through unchanged", () => {
  const r = matchedInput(EXAMPLE);
  assert.equal(r.complete, true);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.counts, { repositories: 2, records: 4 });
  assert.deepEqual(r.input.windows, WINDOWS);
  assert.deepEqual(r.input, releaseWindows(EXAMPLE));
  assert.deepEqual(r.input.repositories, [FULL, LATE]);
  // The same release-days measurement over both projects: the late one shows as missing coverage for the day before.
  const full = matchedDays(r.input).full;
  const { total, ...release } = releaseDays(EXAMPLE);
  assert.deepEqual(full, release);
  assert.equal(total.merges, 3);
});

test("AC-12190904-1: piped into matched-days, only the fully observed project contributes to the paired rates", () => {
  const dir = tmp("onrails-lean-matched-input-");
  put(dir, "release.json", JSON.stringify(EXAMPLE));
  const json = run(SCRIPT, "--json", join(dir, "release.json"));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), { windows: WINDOWS, repositories: [FULL, LATE] });
  put(dir, "matched.json", json.stdout);

  const m = run(MATCHED, "--json", join(dir, "matched.json"));
  assert.equal(m.status, 0, m.stderr);
  const { full, matched } = JSON.parse(m.stdout);
  assert.deepEqual(matched, {
    repositories: 1,
    of: 2,
    before: { merges: 1, fixRounds: 1, mergesPerHour: 0.042, fixRoundsPerMergedPr: 1, coverage: { repositories: 1, missing: 0, complete: true } },
    after: { merges: 1, fixRounds: 0, mergesPerHour: 0.042, fixRoundsPerMergedPr: 0, coverage: { repositories: 1, missing: 0, complete: true } },
    difference: { merges: 0, mergesPerHour: 0, fixRoundsPerMergedPr: -1, complete: true },
  });
  // The full view still counts the late project's merge, and shows its missing day before.
  assert.equal(full.after.merges, 2);
  assert.deepEqual(full.before.coverage, { repositories: 2, missing: 1, complete: false });
  assert.equal(full.difference.complete, false);

  const text = run(SCRIPT, join(dir, "release.json"));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "windows: the 24 hours before the release and the 24 hours from it (half-open, UTC)",
    "repositories: 2, records 4, each observed span and record as supplied",
    "evidence: complete (matched-days input ready; use --json to save it)",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /private-repo|2026-/);
});

test("AC-12190904-2: an absent release, span, records list or repository list is named and no input is emitted", () => {
  const noRelease = matchedInput({ repositories: [FULL] });
  assert.equal(noRelease.complete, false);
  assert.equal(noRelease.input, null);
  assert.deepEqual(noRelease.missing, [{ field: "release", reason: "absent: the release timestamp was not supplied" }]);
  const { observed, ...unobserved } = LATE;
  const { records, ...unrecorded } = FULL;
  const gaps = matchedInput({ release: RELEASE, repositories: [unrecorded, unobserved] });
  assert.equal(gaps.input, null);
  assert.deepEqual(gaps.missing, [
    { field: "repositories[0].records", reason: "absent: no saved records supplied" },
    { field: "repositories[1].observed", reason: "absent: the observation span was not supplied" },
  ]);
  assert.deepEqual(matchedInput({}).missing.map((m) => m.field), ["release", "repositories"]);
  assert.deepEqual(matchedInput({ release: RELEASE, repositories: [] }).missing, [
    { field: "repositories", reason: "empty: no repository observations supplied" },
  ]);
  assert.match(format(noRelease), /^evidence: MISSING for 1 input\(s\); no matched-days input is emitted$/m);
  // An empty records list is a saved observation of no events, not missing evidence.
  assert.equal(matchedInput({ release: RELEASE, repositories: [{ ...FULL, records: [] }] }).complete, true);

  // The CLI exits 1, and its --json output is refused by matched-days, so a gap can't pass as a measurement.
  const dir = tmp("onrails-lean-matched-input-");
  put(dir, "gap.json", JSON.stringify({ release: RELEASE, repositories: [unobserved] }));
  const text = run(SCRIPT, join(dir, "gap.json"));
  assert.equal(text.status, 1);
  assert.match(text.stdout, /^ {2}missing repositories\[0\]\.observed: absent: the observation span was not supplied$/m);
  assert.doesNotMatch(text.stdout, /private-repo|2026-/);
  const json = run(SCRIPT, "--json", join(dir, "gap.json"));
  assert.equal(json.status, 1);
  assert.deepEqual(JSON.parse(json.stdout), {
    missing: [{ field: "repositories[0].observed", reason: "absent: the observation span was not supplied" }],
    complete: false,
  });
  put(dir, "gap-out.json", json.stdout);
  assert.equal(run(MATCHED, join(dir, "gap-out.json")).status, 2);
});

test("bad input is refused with exit 2, naming the field and never its value", () => {
  assert.throws(() => matchedInput({ ...EXAMPLE, windows: {} }), /windows: not accepted/);
  assert.throws(() => matchedInput({ repositories: [FULL], windows: {} }), /windows: not accepted/);
  assert.throws(() => matchedInput({ ...EXAMPLE, release: "2026-12-10 12:00" }), /release: expected an ISO UTC time ending in Z/);
  assert.throws(() => matchedInput({ release: "noon", repositories: [LATE, { name: "x" }] }), /release: expected an ISO UTC/);
  assert.throws(() => matchedInput({ ...EXAMPLE, repositories: {} }), /repositories: expected an array/);
  assert.throws(() => matchedInput({ ...EXAMPLE, repositories: [FULL, FULL] }), /repositories\[1\]\.name: repeats repositories\[0\]/);
  assert.throws(() => matchedInput({ release: RELEASE, repositories: [{ ...FULL, records: [{ kind: "x" }] }] }), /records\[0\]\.kind/);
  const dir = tmp("onrails-lean-matched-input-");
  put(dir, "bad.json", "{ not json");
  put(dir, "release.json", JSON.stringify({ ...EXAMPLE, release: "private 12:00" }));
  const bad = run(SCRIPT, join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^matched-input: input is not valid JSON/);
  const release = run(SCRIPT, join(dir, "release.json"));
  assert.equal(release.status, 2);
  assert.match(release.stderr, /^matched-input: release: expected an ISO UTC time ending in Z/);
  assert.doesNotMatch(release.stderr, /private/);
  assert.equal(run(SCRIPT).status, 2);
  assert.equal(run(SCRIPT, "--json").status, 2);
});
