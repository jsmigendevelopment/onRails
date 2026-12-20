// #3309 slice 1 (M1): place a merge on the release boundary. The example in
// scripts/lean/examples/walkthrough-rate-boundary/ has one fully observed repository with one merge just before the
// release and two beginning at it. The real CLIs, scripts/lean/compare-windows.mjs and scripts/lean/matched-days.mjs,
// are run on it. The expected counts are worked out here from the example's own records with a separate [start, end)
// rule, never from the CLI's parser: one merge before, two after, and matched-days agrees on the one repository.
// Synthetic inputs only; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = "scripts/lean/examples/walkthrough-rate-boundary";
const INPUT = `${DIR}/input.json`;
const COMPARE = "scripts/lean/compare-windows.mjs";
const MATCHED = "scripts/lean/matched-days.mjs";

const input = () => JSON.parse(readFileSync(join(REPO, INPUT), "utf8"));

function run(cli, ...args) {
  const out = spawnSync(process.execPath, [join(REPO, cli), ...args, INPUT], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent rule: a merge is in a window when start <= at < end. */
const inWindow = (at, w) => Date.parse(w.start) <= Date.parse(at) && Date.parse(at) < Date.parse(w.end);
const round3 = (n) => Math.round(n * 1000) / 1000;

function expected() {
  const { windows, repositories } = input();
  const merges = repositories.flatMap((r) => r.records.filter((x) => x.kind === "merged"));
  const side = (w) => {
    const n = merges.filter((m) => inWindow(m.at, w)).length;
    return { merges: n, fixRounds: 0, mergesPerHour: round3(n / 24), fixRoundsPerMergedPr: 0, coverage: { repositories: 1, missing: 0, complete: true } };
  };
  const before = side(windows.before);
  const after = side(windows.after);
  return {
    before,
    after,
    difference: {
      merges: after.merges - before.merges,
      mergesPerHour: round3(after.mergesPerHour - before.mergesPerHour),
      fixRoundsPerMergedPr: 0,
      complete: true,
    },
  };
}

test("3309-1: the example's inputs are the case: adjacent full UTC days, one merge before the release, two from it", () => {
  const { windows, repositories } = input();
  assert.equal(windows.before.end, windows.after.start, "the windows are adjacent");
  for (const w of [windows.before, windows.after]) {
    assert.match(w.start, /T00:00:00Z$/, "each window starts at a UTC midnight");
    assert.equal(Date.parse(w.end) - Date.parse(w.start), 24 * 3600000, "each window is a full day");
  }
  assert.equal(repositories.length, 1);
  const [repo] = repositories;
  assert.deepEqual(repo.observed, { start: windows.before.start, end: windows.after.end }, "the repository is observed for both days");
  const release = windows.after.start;
  const at = repo.records.map((r) => r.at);
  assert.equal(at.filter((t) => Date.parse(t) < Date.parse(release)).length, 1, "one merge before the release");
  assert.equal(at.filter((t) => Date.parse(t) >= Date.parse(release)).length, 2, "two merges from the release on");
  assert.ok(at.includes(release), "one merge lands exactly on the release instant");
  assert.ok(repo.records.every((r) => r.kind === "merged"), "no fix rounds in this example");
});

test("3309-1: compare-windows counts one then two merges, and the merge at the release counts after", () => {
  const want = expected();
  assert.equal(want.before.merges, 1);
  assert.equal(want.after.merges, 2);
  assert.equal(want.before.mergesPerHour, 0.042);
  assert.equal(want.after.mergesPerHour, 0.083);
  assert.deepEqual(JSON.parse(run(COMPARE, "--json")), want);
});

test("3309-1: matched-days agrees on the fully observed repository", () => {
  const want = expected();
  const report = JSON.parse(run(MATCHED, "--json"));
  assert.deepEqual(report.full, want);
  assert.deepEqual(report.matched, { repositories: 1, of: 1, ...want });
});

test("3309-1: the README's commands and worked results match the real CLI output", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  for (const cli of [COMPARE, MATCHED]) assert.ok(readme.includes(`node ${cli} ${INPUT}`), `the copyable command runs ${cli} on the example`);
  const blocks = [...readme.matchAll(/```text\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(blocks.length, 2, "one worked result per command");
  const compare = run(COMPARE);
  assert.equal(blocks[0], compare);
  assert.equal(run(MATCHED), compare + blocks[1], "matched-days prints the full report unchanged, then the matched block");
  assert.match(blocks[0], /^before: merges 1, merges\/hour 0\.042,/m);
  assert.match(blocks[0], /^after: merges 2, merges\/hour 0\.083,/m);
  assert.match(blocks[1], /^matched comparison: 1 of 1 repositories cover both days$/m);
  assert.match(readme, /not a measured run/i, "the example says it is synthetic");
});
