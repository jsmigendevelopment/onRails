// #3098 slice 1: scripts/lean/slice-qa.mjs credits a slice's ready notice only with QA passed at that slice's own head.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { countSliceQa } from "../../scripts/lean/slice-qa.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-qa.mjs", import.meta.url));

// Synthetic heads: no real commit has these.
const HEAD_1 = "a".repeat(40);
const HEAD_2 = "b".repeat(40);

// Named example: two slices of one issue with different heads; only slice 1 passed QA at its notice revision.
const ONE_PASSED = {
  slices: [
    { issue: 9201, slice: 1, sha: HEAD_1 },
    { issue: 9201, slice: 2, sha: HEAD_2 },
  ],
  records: [`QA: pass @ ${HEAD_1}`],
};

// Contrasting input: both slices passed at their own heads.
const BOTH_PASSED = { slices: ONE_PASSED.slices, records: [`QA: pass @ ${HEAD_1}`, `QA: pass @ ${HEAD_2}`] };

function run(input, args = []) {
  const file = join(tmp("onrails-slice-qa-"), "slices.json");
  writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { encoding: "utf8" });
}

test("AC-12-1: only the slice with QA passed at its own head is credited; the sibling is reported without proof", () => {
  assert.deepEqual(countSliceQa(ONE_PASSED), {
    issues: 1, slices: 2, withProof: 1, withoutProof: 1, reasons: { noRecord: 1, failed: 0, flaky: 0 },
    issuesFullyCovered: 0, status: "measured", share: 0.5,
  });
  const res = run(ONE_PASSED);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /1 of 2 slice notices with QA proof at their own revision, 1 without \(50%\)/);
  assert.match(res.stdout, /without proof: 1 no QA record, 0 failed, 0 flaky/);
  assert.match(res.stdout, /0 of 1 issues with proof for every slice/);
});

test("AC-12-1 contrast: both slices passed at their own heads, so both are credited", () => {
  assert.deepEqual(countSliceQa(BOTH_PASSED), {
    issues: 1, slices: 2, withProof: 2, withoutProof: 0, reasons: { noRecord: 0, failed: 0, flaky: 0 },
    issuesFullyCovered: 1, status: "measured", share: 1,
  });
  const res = run(BOTH_PASSED, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).withProof, 2);
});

test("a failed or flaky head is without proof, and a pass at a sibling's head never credits it", () => {
  const r = countSliceQa({
    slices: [{ issue: 9202, slice: "a", sha: HEAD_1 }, { issue: 9202, slice: "b", sha: HEAD_2 }],
    records: [`QA: fail @ ${HEAD_1}`, `QA: pass @ ${HEAD_2}`, `QA: fail @ ${HEAD_2}`],
  });
  assert.equal(r.withProof, 0);
  assert.deepEqual(r.reasons, { noRecord: 0, failed: 1, flaky: 1 });
});

test("empty input is unmeasured, never counted as success", () => {
  const r = countSliceQa({ slices: [], records: [`QA: pass @ ${HEAD_1}`] });
  assert.equal(r.status, "unmeasured");
  assert.equal(r.withProof, 0);
  assert.equal(r.share, null);
  const res = run({ slices: [], records: [] }, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).status, "unmeasured");
  assert.match(run({ slices: [], records: [] }).stdout, /unmeasured/);
});

test("the report holds counts only, never issue numbers, slice names or shas", () => {
  for (const args of [[], ["--json"]]) {
    const res = run(ONE_PASSED, args);
    assert.equal(res.status, 0, res.stderr);
    for (const text of ["9201", HEAD_1.slice(0, 12), HEAD_2.slice(0, 12), "QA: pass"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  const short = run({ slices: [{ issue: 9203, slice: 1, sha: "abc1234" }], records: [] });
  assert.equal(short.status, 2);
  assert.match(short.stderr, /slices\[0\]\.sha/);
  assert.ok(!short.stderr.includes("abc1234"));
  const dup = run({ slices: [{ issue: 9203, slice: 1, sha: HEAD_1 }, { issue: 9203, slice: 1, sha: HEAD_2 }], records: [] });
  assert.equal(dup.status, 2);
  assert.match(dup.stderr, /slices\[1\]\.slice: duplicate/);
  const rec = run({ slices: [], records: ["QA: maybe @ secret"] });
  assert.equal(rec.status, 2);
  assert.match(rec.stderr, /records\[0\]/);
  assert.ok(!rec.stderr.includes("secret"));
  assert.equal(run({ slices: [{ slice: 1, sha: HEAD_1 }], records: [] }).status, 2);
  assert.equal(run({ slices: [] }).status, 2);
  assert.equal(run("{not json").status, 2);
  assert.equal(run({ notices: [] }).status, 2);
});
