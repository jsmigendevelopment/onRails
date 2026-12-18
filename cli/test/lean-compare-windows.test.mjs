// Tests for scripts/lean/compare-windows.mjs (#2512): merges and fix rounds over two 24-hour windows. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compareWindows, format } from "../../scripts/lean/compare-windows.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/compare-windows.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const OBSERVED = { start: "2026-11-30T00:00:00Z", end: "2026-12-04T00:00:00Z" };
const merged = (number, at, extra = {}) => ({ kind: "merged", number, at, ...extra });
const fix = (number, round, extra = {}) => ({ kind: "fix-round", number, round, status: "completed", at: "2026-12-01T06:00:00Z", ...extra });
const repo = (name, records, observed = OBSERVED) => ({ name, observed, records });
const input = (repositories) => ({ windows: WINDOWS, repositories });

test("the same PR number in two repositories counts as two merges, each with its own fix rounds", () => {
  const r = compareWindows(input([
    repo("repo-a", [merged(7, "2026-12-01T10:00:00Z"), fix(7, "r1"), fix(7, "r2")]),
    repo("repo-b", [merged(7, "2026-12-01T11:00:00Z"), fix(7, "r1")]),
  ]));
  assert.equal(r.before.merges, 2);
  assert.equal(r.before.fixRounds, 3);
  assert.equal(r.before.fixRoundsPerMergedPr, 1.5);
  assert.equal(r.before.mergesPerHour, 0.083);
});

test("a duplicate merge record and a duplicate fix round count once", () => {
  const r = compareWindows(input([
    repo("repo-a", [merged(3, "2026-12-02T05:00:00Z"), merged(3, "2026-12-02T05:00:00Z"), fix(3, "r1"), fix(3, "r1")]),
  ]));
  assert.equal(r.after.merges, 1);
  assert.equal(r.after.fixRounds, 1);
});

test("the same repository supplied twice is refused before any rates, without naming it (#2540)", () => {
  const twice = () => repo("repo-a", [merged(6, "2026-12-01T10:00:00Z"), fix(6, "r1")]);
  assert.throws(() => compareWindows(input([twice(), repo("repo-b", []), twice()])), (error) => {
    assert.match(error.message, /^repositories\[2\]\.name: repeats repositories\[0\]/);
    assert.doesNotMatch(error.message, /repo-a/);
    return true;
  });
});

test("a merge exactly on the shared boundary belongs to the after window only", () => {
  const r = compareWindows(input([repo("repo-a", [merged(1, "2026-12-02T00:00:00Z"), merged(2, "2026-12-03T00:00:00Z")])]));
  assert.equal(r.before.merges, 0);
  assert.equal(r.after.merges, 1);
});

test("launch refusals, replayed records and rounds that didn't complete count for nothing", () => {
  const r = compareWindows(input([
    repo("repo-a", [
      merged(4, "2026-12-01T09:00:00Z"),
      merged(5, "2026-12-01T09:00:00Z", { replayed: true }),
      fix(4, "r1"),
      fix(4, "r2", { refused: true }),
      fix(4, "r3", { status: "refused" }),
      fix(4, "r4", { replayed: true }),
      fix(4, "r5", { status: "failed" }),
    ]),
  ]));
  assert.equal(r.before.merges, 1);
  assert.equal(r.before.fixRounds, 1);
});

test("a window with no merges reports an undefined denominator, and the difference says so", () => {
  const r = compareWindows(input([repo("repo-a", [merged(1, "2026-12-02T12:00:00Z"), fix(1, "r1")])]));
  assert.equal(r.before.fixRoundsPerMergedPr, null);
  assert.equal(r.difference.fixRoundsPerMergedPr, null);
  assert.equal(r.difference.mergesPerHour, 0.042);
  const text = format(r);
  assert.match(text, /fix rounds\/merged PR undefined \(no merged PRs\)/);
  assert.match(text, /fix rounds\/merged PR undefined \(a window has no merged PRs\)/);
});

test("missing coverage is reported by count, and the difference is marked incomplete", () => {
  const partial = { start: "2026-12-01T00:00:00Z", end: "2026-12-02T12:00:00Z" };
  const r = compareWindows(input([repo("repo-a", []), repo("repo-b", [], partial), { name: "repo-c", records: [] }]));
  assert.deepEqual(r.before.coverage, { repositories: 3, missing: 1, complete: false });
  assert.deepEqual(r.after.coverage, { repositories: 3, missing: 2, complete: false });
  assert.equal(r.difference.complete, false);
  const text = format(r);
  assert.match(text, /coverage: missing for 2 of 3 repositories/);
  assert.match(text, /incomplete: coverage is missing/);
  assert.match(format(compareWindows(input([]))), /coverage: missing \(no repositories supplied\)/);
});

test("windows must be explicit 24-hour UTC spans", () => {
  const bad = (windows) => () => compareWindows({ windows, repositories: [] });
  assert.throws(bad({ ...WINDOWS, after: { start: "2026-12-02T00:00:00Z", end: "2026-12-02T23:00:00Z" } }), /exactly 24 hours/);
  assert.throws(bad({ ...WINDOWS, before: { start: "2026-12-01T00:00:00+01:00", end: "2026-12-02T00:00:00Z" } }), /ISO UTC/);
  assert.throws(bad({ before: WINDOWS.before }), /windows\.after/);
});

test("AC-Lean-Windows-1: overlapping windows are refused with exit 2; adjacent ones count a boundary merge only after", () => {
  const overlap = { before: WINDOWS.before, after: { start: "2026-12-01T23:00:00Z", end: "2026-12-02T23:00:00Z" } };
  const records = [merged(1, "2026-12-01T23:30:00Z")];
  assert.throws(() => compareWindows({ windows: overlap, repositories: [repo("repo-a", records)] }), /windows\.after\.start: must be at or after windows\.before\.end/);
  const reversed = { before: WINDOWS.after, after: WINDOWS.before };
  assert.throws(() => compareWindows({ windows: reversed, repositories: [] }), /windows overlap or are out of order/);
  const dir = tmp("onrails-lean-");
  put(dir, "overlap.json", JSON.stringify({ windows: overlap, repositories: [repo("secret-repo-name", records)] }));
  const r = spawnSync(process.execPath, [SCRIPT, join(dir, "overlap.json")], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^compare-windows: windows\.after\.start: must be at or after windows\.before\.end/);
  assert.doesNotMatch(r.stderr, /secret-repo-name|overlap\.json|2026-/);
  const adjacent = compareWindows(input([repo("repo-a", [merged(2, WINDOWS.before.end)])]));
  assert.equal(adjacent.before.merges, 0);
  assert.equal(adjacent.after.merges, 1);
});

test("the CLI prints counts and rates without repository names, and exits 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(input([repo("secret-repo-name", [merged(9, "2026-12-01T01:00:00Z"), fix(9, "r1")])])));
  put(dir, "bad.json", "{ not json");
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "in.json"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^before: merges 1, merges\/hour 0\.042, fix rounds 1, fix rounds\/merged PR 1$/m);
  assert.doesNotMatch(ok.stdout, /secret-repo-name|in\.json/);
  assert.equal(JSON.parse(run("--json", join(dir, "in.json")).stdout).difference.merges, -1);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  assert.equal(run().status, 2);
});
