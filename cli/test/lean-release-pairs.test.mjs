// Tests for scripts/lean/release-pairs.mjs (#2969 slice 3): how many comparable projects improved or regressed on each
// metric across the two release days. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { releasePairs } from "../../scripts/lean/release-pairs.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-pairs.mjs", import.meta.url));
const RELEASE = "2026-12-10T12:00:00Z";
const BOTH_DAYS = ["2026-12-09T00:00:00Z", "2026-12-12T00:00:00Z"];
const merged = (number, at) => ({ kind: "merged", number, at });
const round = (number, id, at) => ({ kind: "fix-round", number, round: id, status: "completed", at });
const repo = (name, [start, end], records = []) => ({ name, observed: { start, end }, records });

/**
 * AC-191411-3 example. Project a: 2 merges and 1 fix round before, 1 merge and 2 fix rounds after (both metrics worse).
 * Project b: 1 merge and 2 fix rounds before, 2 merges and 1 fix round after (both better), one merge exactly at the cut.
 * Together: 3 merges and 3 fix rounds on each day, so the aggregate is flat. Project c starts reporting at the release.
 */
const EXAMPLE = {
  release: RELEASE,
  repositories: [
    repo("private-repo-a", BOTH_DAYS, [
      merged(1, "2026-12-09T13:00:00Z"), round(1, "r1", "2026-12-09T12:30:00Z"),
      merged(2, "2026-12-10T11:59:00Z"),
      merged(3, "2026-12-10T15:00:00Z"), round(3, "r1", "2026-12-10T13:00:00Z"), round(3, "r2", "2026-12-10T14:00:00Z"),
    ]),
    repo("private-repo-b", BOTH_DAYS, [
      merged(7, "2026-12-10T08:00:00Z"), round(7, "r1", "2026-12-10T06:00:00Z"), round(7, "r2", "2026-12-10T07:00:00Z"),
      merged(8, RELEASE), round(8, "r1", "2026-12-10T11:00:00Z"),
      merged(9, "2026-12-11T09:00:00Z"),
    ]),
    repo("private-repo-c", [RELEASE, "2026-12-12T00:00:00Z"], [merged(4, RELEASE), merged(5, "2026-12-10T20:00:00Z")]),
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function write(name, input) {
  const dir = tmp("onrails-lean-release-pairs-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-191411-3: two projects moving in opposite directions under a flat aggregate count as one better, one worse", () => {
  const file = write("example.json", EXAMPLE);
  const text = run(file);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "release pairs: 2 of 3 repositories cover both full days (1 left out)",
    "  merges/hour: improved 1, unchanged 0, worse 1, unmeasured 0",
    "  fix rounds/merged PR: improved 1, unchanged 0, worse 1, unmeasured 0",
    "  aggregate over those repositories (after - before): merges/hour 0, fix rounds/merged PR 0",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /private-repo/);

  const json = run("--json", file);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), {
    repositories: 3,
    comparable: 2,
    leftOut: 1,
    measured: true,
    mergesPerHour: { improved: 1, unchanged: 0, worse: 1, unmeasured: 0 },
    fixRoundsPerMergedPr: { improved: 1, unchanged: 0, worse: 1, unmeasured: 0 },
    aggregate: { mergesPerHour: 0, fixRoundsPerMergedPr: 0 },
  });
});

test("AC-191411-3: a merge exactly at the cut counts on the day after, so moving it changes the direction", () => {
  const at = (when) => repo("x", BOTH_DAYS, [merged(1, "2026-12-09T20:00:00Z"), merged(2, when)]);
  const onCut = releasePairs({ release: RELEASE, repositories: [at(RELEASE)] });
  assert.deepEqual(onCut.mergesPerHour, { improved: 0, unchanged: 1, worse: 0, unmeasured: 0 });
  const justBefore = releasePairs({ release: RELEASE, repositories: [at("2026-12-10T11:59:59Z")] });
  assert.deepEqual(justBefore.mergesPerHour, { improved: 0, unchanged: 0, worse: 1, unmeasured: 0 });
});

test("AC-191411-3: an empty period leaves the fix-round rate unmeasured, never improved or unchanged", () => {
  const quiet = repo("quiet", BOTH_DAYS);
  const afterOnly = repo("after-only", BOTH_DAYS, [merged(1, "2026-12-10T13:00:00Z")]);
  const r = releasePairs({ release: RELEASE, repositories: [quiet, afterOnly] });
  assert.equal(r.comparable, 2);
  assert.deepEqual(r.mergesPerHour, { improved: 1, unchanged: 1, worse: 0, unmeasured: 0 });
  assert.deepEqual(r.fixRoundsPerMergedPr, { improved: 0, unchanged: 0, worse: 0, unmeasured: 2 });
  assert.equal(r.aggregate.fixRoundsPerMergedPr, null);
  assert.match(run(write("quiet.json", { release: RELEASE, repositories: [quiet] })).stdout,
    /fix rounds\/merged PR: improved 0, unchanged 0, worse 0, unmeasured 1\n.*fix rounds\/merged PR undefined \(a day has no merged PRs\)/s);
});

test("AC-191411-3: no comparable project is missing evidence, not a success", () => {
  const onlyAfter = write("partial.json", { release: RELEASE, repositories: [EXAMPLE.repositories[2]] });
  const text = run(onlyAfter);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, "release pairs: missing (0 of 1 repositories cover both full days); nothing is compared\n");
  const r = JSON.parse(run("--json", onlyAfter).stdout);
  assert.equal(r.measured, false);
  assert.equal(r.aggregate, null);
  assert.deepEqual(r.mergesPerHour, { improved: 0, unchanged: 0, worse: 0, unmeasured: 0 });

  const none = run(write("empty.json", { release: RELEASE, repositories: [] }));
  assert.equal(none.stdout, "release pairs: missing (0 of 0 repositories cover both full days); nothing is compared\n");
});

test("bad input exits 2 without echoing values; repeated names and supplied windows are refused", () => {
  const bad = run(write("bad.json", { ...EXAMPLE, release: "2026-12-10 12:00 private" }));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^release-pairs: release: expected an ISO UTC time ending in Z/);
  assert.doesNotMatch(bad.stderr, /private/);
  const twice = run(write("twice.json", { release: RELEASE, repositories: [EXAMPLE.repositories[0], EXAMPLE.repositories[0]] }));
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /repositories\[1\]\.name: repeats repositories\[0\]/);
  assert.doesNotMatch(twice.stderr, /private/);
  assert.match(run(write("windows.json", { ...EXAMPLE, windows: {} })).stderr, /windows: not accepted/);
  assert.equal(run().status, 2);
  assert.equal(run("--json").status, 2);
});
