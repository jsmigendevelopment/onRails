// #3098 slice 3: scripts/lean/slice-citations.mjs attributes a decision citation to the slice that changed the decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { countSliceCitations } from "../../scripts/lean/slice-citations.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-citations.mjs", import.meta.url));

// Synthetic ids that no real decision has, cited at run time so decision-ids.test.mjs's scan never reads them.
const cite = (id) => `decision ${id}`;

// Named example: slice 1 changes the decision file but doesn't cite it; its sibling, slice 2, cites it and changes none.
const SIBLING_CITES = {
  slices: [
    { issue: 9101, slice: 1, changed: ["docs/decisions/9101-1.md", "scripts/a.mjs"], body: "Part of #9101 (slice 1)" },
    { issue: 9101, slice: 2, changed: ["scripts/b.mjs"], body: `Per ${cite("9101-1")}.\n\nPart of #9101 (slice 2)` },
  ],
};

// Contrasting input: the changing slice cites its own decision; the sibling cites nothing and changes none.
const SELF_CITES = {
  slices: [
    { issue: 9101, slice: 1, changed: ["docs/decisions/9101-1.md", "scripts/a.mjs"], body: `Adds ${cite("9101-1")}.\n\nPart of #9101 (slice 1)` },
    { issue: 9101, slice: 2, changed: ["scripts/b.mjs"], body: "Part of #9101 (slice 2)" },
  ],
};

function run(input, args = []) {
  const file = join(tmp("onrails-slice-citations-"), "slices.json");
  writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { encoding: "utf8" });
}

test("AC-12-3: the changing slice counts missing, and the citing sibling with no decision change is excluded", () => {
  assert.deepEqual(countSliceCitations(SIBLING_CITES), {
    issues: 1, slices: 2, eligible: 1, skipped: 1, slicesMatching: 0, slicesMissing: 1, slicesUnknown: 0,
    citations: { matching: 0, missing: 1, unknown: 0 }, status: "measured",
  });
  const res = run(SIBLING_CITES);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /1 of 1 eligible slices missing a citation, 0 matching, 0 unknown/);
  assert.match(res.stdout, /1 of 2 slices changed no decision file \(excluded\) across 1 issues/);
});

test("AC-12-3 contrast: the changing slice citing its own decision matches, the sibling is still excluded", () => {
  assert.deepEqual(countSliceCitations(SELF_CITES), {
    issues: 1, slices: 2, eligible: 1, skipped: 1, slicesMatching: 1, slicesMissing: 0, slicesUnknown: 0,
    citations: { matching: 1, missing: 0, unknown: 0 }, status: "measured",
  });
});

test("empty input and slices with no decision change are unmeasured, never counted as success", () => {
  for (const input of [{ slices: [] }, { slices: [SIBLING_CITES.slices[1]] }]) {
    const r = countSliceCitations(input);
    assert.equal(r.status, "unmeasured");
    assert.equal(r.eligible, 0);
    assert.equal(r.slicesMatching, 0);
  }
  const res = run({ slices: [] }, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).status, "unmeasured");
  assert.match(run({ slices: [] }).stdout, /unmeasured/);
});

test("a slice whose body isn't recorded counts unknown, never missing or matching", () => {
  const r = countSliceCitations({ slices: [{ issue: 9102, slice: "a", changed: ["docs/decisions/9102-1.md"], body: null }] });
  assert.equal(r.slicesUnknown, 1);
  assert.deepEqual(r.citations, { matching: 0, missing: 0, unknown: 1 });
});

test("the report holds counts only, never issue numbers, ids, paths or body text", () => {
  for (const args of [[], ["--json"]]) {
    const res = run(SIBLING_CITES, args);
    assert.equal(res.status, 0, res.stderr);
    for (const text of ["9101", "docs/decisions", "scripts/", "Part of"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  const bad = run({ slices: [{ issue: 9103, slice: 1, changed: "secret-path" }] });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /slices\[0\]\.changed/);
  assert.ok(!bad.stderr.includes("secret-path"));
  const dup = run({ slices: [{ issue: 9103, slice: 1, changed: [] }, { issue: 9103, slice: 1, changed: [] }] });
  assert.equal(dup.status, 2);
  assert.match(dup.stderr, /slices\[1\]\.slice: duplicate/);
  assert.equal(run({ slices: [{ slice: 1, changed: [] }] }).status, 2);
  assert.equal(run("{not json").status, 2);
  assert.equal(run({ records: [] }).status, 2);
});
