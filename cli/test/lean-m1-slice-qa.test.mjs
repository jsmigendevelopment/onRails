// #3098 slice 1: scripts/lean/slice-qa.mjs matches each slice's ready notice to QA at that slice's own revision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { countSliceQa } from "../../scripts/lean/slice-qa.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-qa.mjs", import.meta.url));

// Synthetic full shas, one per slice head.
const A = "a".repeat(40);
const B = "b".repeat(40);

// Named example: two slices of one issue with different heads; QA passed only at slice 1's head.
const ONE_PASSED = {
  slices: [{ issue: 9201, slice: 1, sha: A }, { issue: 9201, slice: 2, sha: B }],
  records: [`QA: pass @ ${A}`],
};

// Contrasting input: both heads passed, so both notices are credited.
const BOTH_PASSED = { ...ONE_PASSED, records: [`QA: pass @ ${A}`, `QA: pass @ ${B}`] };

function run(input, args = []) {
  const file = join(tmp("onrails-slice-qa-"), "slices.json");
  writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { encoding: "utf8" });
}

test("AC-12-1: only the slice with passing QA at its own head is credited; the sibling is reported without proof", () => {
  assert.deepEqual(countSliceQa(ONE_PASSED), {
    issues: 1, slicedIssues: 1, slices: 2, withProof: 1, withoutProof: 1,
    reasons: { noRecord: 1, failed: 0, flaky: 0 }, share: 0.5, status: "measured",
  });
  const res = run(ONE_PASSED);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /1 of 2 slice notices with QA proof at their own revision, 1 without \(50%\)/);
  assert.match(res.stdout, /without proof: 1 no QA record, 0 failed, 0 flaky/);
});

test("AC-12-1 contrast: both heads passed, so both slice notices are credited", () => {
  assert.deepEqual(countSliceQa(BOTH_PASSED), {
    issues: 1, slicedIssues: 1, slices: 2, withProof: 2, withoutProof: 0,
    reasons: { noRecord: 0, failed: 0, flaky: 0 }, share: 1, status: "measured",
  });
});

test("a fail, or a pass and a fail, at a slice's head is never proof", () => {
  const r = countSliceQa({ ...ONE_PASSED, records: [`QA: pass @ ${A}`, `QA: fail @ ${A}`, `QA: fail @ ${B}`] });
  assert.equal(r.withProof, 0);
  assert.deepEqual(r.reasons, { noRecord: 0, failed: 1, flaky: 1 });
});

test("empty input is unmeasured, never counted as success", () => {
  const r = countSliceQa({ slices: [], records: [`QA: pass @ ${A}`] });
  assert.equal(r.status, "unmeasured");
  assert.equal(r.withProof, 0);
  assert.equal(r.share, null);
  const res = run({ slices: [], records: [] }, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).status, "unmeasured");
  assert.match(run({ slices: [], records: [] }).stdout, /unmeasured/);
});

test("the report holds counts only, never issue numbers, shas or record text", () => {
  for (const args of [[], ["--json"]]) {
    const res = run(ONE_PASSED, args);
    assert.equal(res.status, 0, res.stderr);
    for (const text of ["9201", A, B, "QA: pass"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  const short = run({ slices: [{ issue: 9202, slice: 1, sha: "abc1234" }], records: [] });
  assert.equal(short.status, 2);
  assert.match(short.stderr, /slices\[0\]\.sha/);
  assert.ok(!short.stderr.includes("abc1234"));
  const line = run({ slices: [], records: ["secret-line"] });
  assert.equal(line.status, 2);
  assert.match(line.stderr, /records\[0\]/);
  assert.ok(!line.stderr.includes("secret-line"));
  const dup = run({ slices: [{ issue: 9202, slice: 1, sha: A }, { issue: 9202, slice: 1, sha: B }], records: [] });
  assert.equal(dup.status, 2);
  assert.match(dup.stderr, /slices\[1\]\.slice: duplicate/);
  assert.equal(run({ slices: [] }).status, 2);
  assert.equal(run("{not json").status, 2);
  assert.equal(run({ notices: [] }).status, 2);
});
