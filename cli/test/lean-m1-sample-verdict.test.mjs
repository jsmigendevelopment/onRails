// Tests for scripts/lean/sample-verdict.mjs (#3102 slice 4): review-verdict-present outcomes pooled across saved
// usage.mjs reports from separate worker runs. Synthetic reports only, rendered by usage.mjs itself so the format
// can't drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { poolVerdicts, RULE } from "../../scripts/lean/sample-verdict.mjs";
import { emptyCounts, renderSection } from "../../scripts/lean/usage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/sample-verdict.mjs", import.meta.url));

/** A saved usage report with the given rule counts ({ rule: [held, broke, unknown] }); others stay at zero. */
function report(rules) {
  const counts = emptyCounts(["build"]);
  for (const [rule, [held, broke, unknown]] of Object.entries(rules)) counts.rules[rule] = { held, broke, unknown };
  return renderSection(counts, "2026-12-19");
}

/** Writes the reports to a temp dir and runs the command; `--compare` passes through as is. */
function run(...items) {
  const dir = tmp("onrails-lean-sample-verdict-");
  const args = items.map((item, i) => {
    if (item === "--compare") return item;
    put(dir, `r${i}.md`, item);
    return join(dir, `r${i}.md`);
  });
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
}

const OPEN = { reports: 0, measuredReports: 0, held: 0, broke: 0, unknown: 0, measured: 0, rate: null, status: "open" };

// Run A: 2 recorded verdicts. Run B: 1 recorded, 1 missing. Other rules carry counts that must not leak in.
const RUN_A = report({ [RULE]: [2, 0, 0], "background-via-registry": [5, 0, 0], "issue-read-via-trust": [2, 7, 0] });
const RUN_B = report({ [RULE]: [1, 1, 0], "pr-body-cites-decision": [0, 3, 4] });

test("AC-12-4: three recorded and one missing verdict across two runs measure 3 of 4, the empty comparison stays open", () => {
  const expected = {
    rule: RULE,
    period: { reports: 2, measuredReports: 2, held: 3, broke: 1, unknown: 0, measured: 4, rate: 0.75, status: "measured" },
    comparison: OPEN,
    change: null,
  };
  assert.deepEqual(poolVerdicts([RUN_A, RUN_B]), expected);
  assert.deepEqual(poolVerdicts([RUN_A, RUN_B], []), expected);
  for (const args of [[RUN_A, RUN_B, "--compare"], [RUN_A, RUN_B]]) {
    const out = run(...args);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), expected);
    for (const other of ["background-via-registry", "issue-read-via-trust", "pr-body-cites-decision", "r0.md", "/tmp"]) {
      assert.ok(!out.stdout.includes(other), `output leaks ${other}`);
    }
  }
});

test("AC-12-4: a comparison run without verdict outcomes stays open and adds no observations", () => {
  const silent = report({ [RULE]: [0, 0, 2], "background-via-registry": [9, 9, 9] });
  const out = run(RUN_A, RUN_B, "--compare", silent);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.deepEqual(result.comparison, { ...OPEN, reports: 1, unknown: 2 });
  assert.equal(result.period.measured, 4);
  assert.equal(result.change, null);
});

test("AC-12-4 contrast: runs with only unknown or no verdict outcomes leave the period open and exit 1, never success", () => {
  const unknownOnly = report({ [RULE]: [0, 0, 3], "background-via-registry": [4, 1, 0] });
  const zeros = report({ "issue-read-via-trust": [6, 0, 0] });
  const expected = { rule: RULE, period: { ...OPEN, reports: 2, unknown: 3 }, comparison: OPEN, change: null };
  assert.deepEqual(poolVerdicts([unknownOnly, zeros]), expected);
  const out = run(unknownOnly, zeros);
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), expected);
});

test("two measured periods give a change in rate", () => {
  const before = report({ [RULE]: [1, 3, 0] });
  const result = poolVerdicts([RUN_A, RUN_B], [before]);
  assert.deepEqual(result.comparison, { reports: 1, measuredReports: 1, held: 1, broke: 3, unknown: 0, measured: 4, rate: 0.25, status: "measured" });
  assert.equal(result.change, 0.5);
});

test("no period reports, a repeated or missing file, or a file without a usage section is refused with exit 2 and no file text", () => {
  assert.throws(() => poolVerdicts([]), /no reports given/);
  for (const args of [[], ["--compare"], ["--json"]]) {
    const out = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
    assert.equal(out.status, 2);
    assert.match(out.stderr, /^usage: sample-verdict\.mjs/);
  }
  const dir = tmp("onrails-lean-sample-verdict-");
  put(dir, "a.md", RUN_A);
  const twice = spawnSync(process.execPath, [SCRIPT, join(dir, "a.md"), "--compare", join(dir, "a.md")], { encoding: "utf8", env: safeEnv() });
  assert.equal(twice.status, 2);
  assert.equal(twice.stderr, "sample-verdict: the same report is given twice\n");
  const missing = spawnSync(process.execPath, [SCRIPT, "/nonexistent/secret-project/a.md"], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.equal(missing.stderr, "sample-verdict: input file not found\n");
  const bad = run(RUN_A, "--compare", "private-project notes, no usage section here");
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /^sample-verdict: comparison report 1: no usage section/);
  assert.doesNotMatch(bad.stderr, /private-project/);
});
