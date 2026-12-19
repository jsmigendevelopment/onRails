// Tests for scripts/lean/release-coverage.mjs (#2969 slice 1): how many projects cover both full release days.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { releaseCoverage } from "../../scripts/lean/release-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-coverage.mjs", import.meta.url));
const RELEASE = "2026-12-10T12:00:00Z";
const merged = (number, at) => ({ kind: "merged", number, at });
const repo = (name, start, end, records = []) => ({ name, observed: { start, end }, records });

/** AC-191411-1 example: one project covers both days, another starts reporting exactly at the release. */
const EXAMPLE = {
  release: RELEASE,
  repositories: [
    repo("private-repo-a", "2026-12-09T00:00:00Z", "2026-12-12T00:00:00Z", [merged(1, "2026-12-10T11:59:00Z")]),
    repo("private-repo-b", RELEASE, "2026-12-12T00:00:00Z", [merged(2, RELEASE)]),
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function write(name, input) {
  const dir = tmp("onrails-lean-release-coverage-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-191411-1: one project covers both days and one starting at the release covers the day after only", () => {
  const file = write("example.json", EXAMPLE);
  const text = run(file);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "release coverage: 2 repositories supplied",
    "  both full days: 1",
    "  day before only: 0",
    "  day after only: 1",
    "  neither full day: 0",
    "  incomplete: 1 of 2 repositories lack a full day",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /private-repo/);

  const json = run("--json", file);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), {
    repositories: 2, both: 1, beforeOnly: 0, afterOnly: 1, neither: 0, measured: true, complete: false,
  });
});

test("AC-191411-1: an observation ending exactly at the cut covers the day before only", () => {
  const r = releaseCoverage({ release: RELEASE, repositories: [repo("x", "2026-12-09T12:00:00Z", RELEASE)] });
  assert.deepEqual([r.both, r.beforeOnly, r.afterOnly, r.neither], [0, 1, 0, 0]);
});

test("AC-191411-1: a partial day is not a full day, and no observed span counts as neither", () => {
  const r = releaseCoverage({
    release: RELEASE,
    repositories: [
      repo("half-before", "2026-12-10T00:00:00Z", "2026-12-12T00:00:00Z"), // before day starts 12-09T12:00: after only
      repo("short-after", "2026-12-09T00:00:00Z", "2026-12-11T11:59:00Z"), // after day ends 12-11T12:00: before only
      repo("one-minute-short", "2026-12-09T12:01:00Z", "2026-12-11T11:59:00Z"),
      { name: "unobserved", records: [merged(1, "2026-12-10T13:00:00Z")] },
    ],
  });
  assert.deepEqual([r.both, r.beforeOnly, r.afterOnly, r.neither], [0, 1, 1, 2]);
  assert.equal(r.complete, false);
});

test("AC-191411-1: an empty period (no merges) on fully observed days still counts as both full days", () => {
  const r = releaseCoverage({ release: RELEASE, repositories: [repo("quiet", "2026-12-09T12:00:00Z", "2026-12-11T12:00:00Z")] });
  assert.deepEqual(r, { repositories: 1, both: 1, beforeOnly: 0, afterOnly: 0, neither: 0, measured: true, complete: true });
});

test("AC-191411-1: no repositories is missing coverage, not a success", () => {
  const file = write("empty.json", { release: RELEASE, repositories: [] });
  const text = run(file);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, "release coverage: missing (no repositories supplied); no full day is observed\n");
  const r = JSON.parse(run("--json", file).stdout);
  assert.equal(r.measured, false);
  assert.equal(r.complete, false);
});

test("bad input exits 2 without echoing values; repeated names and supplied windows are refused", () => {
  const bad = run(write("bad.json", { ...EXAMPLE, release: "2026-12-10 12:00 private" }));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^release-coverage: release: expected an ISO UTC time ending in Z/);
  assert.doesNotMatch(bad.stderr, /private/);
  const twice = run(write("twice.json", { release: RELEASE, repositories: [EXAMPLE.repositories[0], EXAMPLE.repositories[0]] }));
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /repositories\[1\]\.name: repeats repositories\[0\]/);
  assert.doesNotMatch(twice.stderr, /private/);
  assert.match(run(write("windows.json", { ...EXAMPLE, windows: {} })).stderr, /windows: not accepted/);
  assert.equal(run().status, 2);
  assert.equal(run("--json").status, 2);
});
