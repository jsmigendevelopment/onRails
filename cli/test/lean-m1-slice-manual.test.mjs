// #3098 slice 2: scripts/lean/slice-manual.mjs shows whether each demonstrated slice had a manual run. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { countSliceManual } from "../../scripts/lean/slice-manual.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-manual.mjs", import.meta.url));

const TABLE = [
  "| Input | Expected | Actual | Result |",
  "|---|---|---|---|",
  "| 2 minutes | about 2 min | 2 min | pass |",
].join("\n");
const PAGE_LOADED = "Tested by hand: the page loaded and looks good.";

// Named example: slice 1 has a filled test table; its sibling, slice 2, only claims the page loaded.
const TABLE_AND_CLAIM = {
  slices: [
    { issue: 9201, slice: 1, report: `${TABLE}\n\nPart of #9201 (slice 1)` },
    { issue: 9201, slice: 2, report: `${PAGE_LOADED}\n\nPart of #9201 (slice 2)` },
  ],
};

// Contrasting input: both slices carry a filled table, so the parent issue is fully documented.
const BOTH_TABLES = {
  slices: [
    { issue: 9201, slice: 1, report: TABLE },
    { issue: 9201, slice: 2, report: TABLE.replace("pass", "fail") },
  ],
};

function run(input, args = []) {
  const file = join(tmp("onrails-slice-manual-"), "slices.json");
  writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { encoding: "utf8" });
}

test("AC-12-2: a table and a sibling's page-load claim are one documented run of two, and the parent is not credited", () => {
  assert.deepEqual(countSliceManual(TABLE_AND_CLAIM), {
    issues: 1, slices: 2, recorded: 2, unrecorded: 0, runs: 1, noRun: 1, pass: 1, fail: 0, unknown: 0,
    parents: { documented: 0, partial: 1, none: 0 }, status: "measured",
  });
  const res = run(TABLE_AND_CLAIM);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^slice manual runs: 1 of 2 recorded slices documented a run \(pass 1, fail 0, unknown 0\), 1 no documented run, 0 unrecorded$/m);
  assert.match(res.stdout, /^ {2}parent issues: 0 of 1 fully documented, 1 partial, 0 with no documented run$/m);
});

test("AC-12-2 contrast: two filled tables are two runs of two and the parent is fully documented", () => {
  assert.deepEqual(countSliceManual(BOTH_TABLES), {
    issues: 1, slices: 2, recorded: 2, unrecorded: 0, runs: 2, noRun: 0, pass: 1, fail: 1, unknown: 0,
    parents: { documented: 1, partial: 0, none: 0 }, status: "measured",
  });
  const res = run(BOTH_TABLES, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).runs, 2);
});

test("empty input and slices with no recorded report are unmeasured, never counted as success", () => {
  for (const input of [{ slices: [] }, { slices: [{ issue: 9202, slice: 1, report: null }, { issue: 9202, slice: 2 }] }]) {
    const r = countSliceManual(input);
    assert.equal(r.status, "unmeasured");
    assert.equal(r.runs, 0);
    assert.equal(r.parents.documented, 0);
  }
  const res = run({ slices: [] }, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).status, "unmeasured");
  assert.match(run({ slices: [] }).stdout, /unmeasured/);
});

test("an unrecorded report is unrecorded, never no run, and keeps its parent from full credit", () => {
  const r = countSliceManual({ slices: [{ issue: 9203, slice: "a", report: TABLE }, { issue: 9203, slice: "b", report: null }] });
  assert.equal(r.unrecorded, 1);
  assert.equal(r.noRun, 0);
  assert.equal(r.runs, 1);
  assert.deepEqual(r.parents, { documented: 0, partial: 1, none: 0 });
});

test("slices of different issues are counted per parent", () => {
  const r = countSliceManual({ slices: [
    { issue: 9204, slice: 1, report: TABLE },
    { issue: 9205, slice: 1, report: PAGE_LOADED },
  ] });
  assert.equal(r.issues, 2);
  assert.deepEqual(r.parents, { documented: 1, partial: 0, none: 1 });
});

test("the report holds counts only, never issue numbers, slice names or report text", () => {
  for (const args of [[], ["--json"]]) {
    const res = run(TABLE_AND_CLAIM, args);
    assert.equal(res.status, 0, res.stderr);
    for (const text of ["9201", "page loaded", "2 minutes", "Part of"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  const bad = run({ slices: [{ issue: 9206, slice: 1, report: ["secret-text"] }] });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /slices\[0\]\.report/);
  assert.ok(!bad.stderr.includes("secret-text"));
  const dup = run({ slices: [{ issue: 9206, slice: 1, report: null }, { issue: 9206, slice: 1, report: null }] });
  assert.equal(dup.status, 2);
  assert.match(dup.stderr, /slices\[1\]\.slice: duplicate/);
  assert.equal(run({ slices: [{ slice: 1, report: null }] }).status, 2);
  assert.equal(run("{not json").status, 2);
  assert.equal(run({ records: [] }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});
