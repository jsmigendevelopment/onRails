// Tests for scripts/lean/sample-registry.mjs (#3102 slice 3): background-via-registry outcomes combined across saved
// usage.mjs reports from separate worker groups. Synthetic reports only, rendered by usage.mjs itself so the format
// can't drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { combineRegistry, RULE } from "../../scripts/lean/sample-registry.mjs";
import { emptyCounts, renderSection } from "../../scripts/lean/usage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/sample-registry.mjs", import.meta.url));

/** A saved usage report with the given rule counts ({ rule: [held, broke, unknown] }); others stay at zero. */
function report(rules) {
  const counts = emptyCounts(["build"]);
  for (const [rule, [held, broke, unknown]] of Object.entries(rules)) counts.rules[rule] = { held, broke, unknown };
  return renderSection(counts, "2026-12-19");
}

function run(...reports) {
  const dir = tmp("onrails-lean-sample-registry-");
  const files = reports.map((text, i) => {
    put(dir, `r${i}.md`, text);
    return join(dir, `r${i}.md`);
  });
  return spawnSync(process.execPath, [SCRIPT, ...files], { encoding: "utf8", env: safeEnv() });
}

// Group A: 1 held, 1 broke. Group B: 2 broke, 2 unknown. Other rules carry counts that must not leak in.
const GROUP_A = report({ [RULE]: [1, 1, 0], "review-verdict-present": [5, 0, 0], "issue-read-via-trust": [2, 7, 0] });
const GROUP_B = report({ [RULE]: [0, 2, 2], "pr-body-cites-decision": [0, 3, 4] });

test("AC-12-3: one held and three broken plus two unknown across two reports measure 1 of 4, two unknown, other rules excluded", () => {
  const expected = {
    rule: RULE,
    reports: 2,
    measuredReports: 2,
    held: 1,
    broke: 3,
    unknown: 2,
    measured: 4,
    rate: 0.25,
    status: "measured",
  };
  assert.deepEqual(combineRegistry([GROUP_A, GROUP_B]), expected);
  const out = run(GROUP_A, GROUP_B);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), expected);
  for (const other of ["review-verdict-present", "issue-read-via-trust", "pr-body-cites-decision"]) {
    assert.doesNotMatch(out.stdout, new RegExp(other));
  }
});

test("AC-12-3 contrast: reports with only unknown or no registry outcomes are unmeasured and exit 1, never success", () => {
  const unknownOnly = report({ [RULE]: [0, 0, 3], "review-verdict-present": [4, 1, 0] });
  const zeros = report({ "issue-read-via-trust": [6, 0, 0] });
  const expected = {
    rule: RULE,
    reports: 2,
    measuredReports: 0,
    held: 0,
    broke: 0,
    unknown: 3,
    measured: 0,
    rate: null,
    status: "unmeasured",
  };
  assert.deepEqual(combineRegistry([unknownOnly, zeros]), expected);
  const out = run(unknownOnly, zeros);
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), expected);
});

test("a report without registry outcomes adds no observations to a measured sample", () => {
  const silent = report({ "review-verdict-present": [9, 9, 9] });
  const result = combineRegistry([GROUP_A, GROUP_B, silent]);
  assert.equal(result.reports, 3);
  assert.equal(result.measuredReports, 2);
  assert.equal(result.measured, 4);
  assert.equal(result.rate, 0.25);
});

test("no reports, a missing file or a file without a usage section is refused with exit 2 and no file text", () => {
  assert.throws(() => combineRegistry([]), /no reports given/);
  const none = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /^usage: sample-registry\.mjs/);
  const missing = spawnSync(process.execPath, [SCRIPT, "/nonexistent/secret-project/a.md"], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.equal(missing.stderr, "sample-registry: input file not found\n");
  const bad = run(GROUP_A, "private-project notes, no usage section here");
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /^sample-registry: report 2: no usage section/);
  assert.doesNotMatch(bad.stderr, /private-project/);
});
