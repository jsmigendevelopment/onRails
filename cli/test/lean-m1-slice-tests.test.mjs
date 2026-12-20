// #3098 slice 4: scripts/lean/slice-tests.mjs measures newly skipped tests per slice of one shared issue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { countSliceSkips } from "../../scripts/lean/slice-tests.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/slice-tests.mjs", import.meta.url));

/** Synthetic TAP in the format `node --test --test-reporter=tap` prints: [name, directive] per test. */
const tap = (...tests) => [
  "TAP version 13",
  ...tests.flatMap(([name, skip], i) => [`# Subtest: ${name}`, `ok ${i + 1} - ${name}${skip ? " # SKIP" : ""}`]),
  `1..${tests.length}`,
  "",
].join("\n");

const PASSING = tap(["adds an item"], ["charges tax"]);
const TAX_SKIPPED = tap(["adds an item"], ["charges tax", true]);

/** Writes the TAP runs and slices.json into one temp dir; `runs` maps a file name to its TAP text. */
function save(slices, runs) {
  const dir = tmp("onrails-slice-tests-");
  for (const [name, text] of Object.entries(runs)) writeFileSync(join(dir, name), text);
  const file = join(dir, "slices.json");
  writeFileSync(file, typeof slices === "string" ? slices : JSON.stringify({ slices }));
  return { dir, file };
}

// Named example: slice 1's pair introduces a skip; slice 2's pair carries an existing skip forward; slice 3 has only a
// before run, so it has no comparison.
const SHARED = {
  slices: [
    { issue: 9201, slice: 1, before: "s1-before.tap", after: "s1-after.tap" },
    { issue: 9201, slice: 2, before: "s2-before.tap", after: "s2-after.tap" },
    { issue: 9201, slice: 3, before: "s3-before.tap", after: null },
  ],
  runs: { "s1-before.tap": PASSING, "s1-after.tap": TAX_SKIPPED, "s2-before.tap": TAX_SKIPPED, "s2-after.tap": TAX_SKIPPED, "s3-before.tap": PASSING },
};

// Contrasting input: the same three slices, but slice 1's after run still passes, so no slice introduces a skip.
const NONE_NEW = { slices: SHARED.slices, runs: { ...SHARED.runs, "s1-after.tap": PASSING } };

function run(example, args = []) {
  const { file } = save(example.slices, example.runs);
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { encoding: "utf8" });
}

test("AC-12-4: one TAP pair introduces a skip, one carries it forward, and the slice without a pair stays unknown", () => {
  const { dir } = save(SHARED.slices, SHARED.runs);
  assert.deepEqual(countSliceSkips({ slices: SHARED.slices }, dir), {
    issues: 1, slices: 3, compared: 2, affected: 1, unaffected: 1, unknown: 1,
    tests: { compared: 4, newlySkipped: 1, stillSkipped: 1, removed: 0, added: 0 }, status: "measured",
  });
  const res = run(SHARED);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /1 of 2 compared slices newly skip a test, 1 do not/);
  assert.match(res.stdout, /1 newly skipped, 1 already skipped, 0 deleted, 0 added, 4 in both runs/);
  assert.match(res.stdout, /1 of 3 slices have no comparison \(unknown\) across 1 issues/);
});

test("AC-12-4 contrast: with no skip introduced, no slice is affected and the third is still unknown", () => {
  const { dir } = save(NONE_NEW.slices, NONE_NEW.runs);
  assert.deepEqual(countSliceSkips({ slices: NONE_NEW.slices }, dir), {
    issues: 1, slices: 3, compared: 2, affected: 0, unaffected: 2, unknown: 1,
    tests: { compared: 4, newlySkipped: 0, stillSkipped: 1, removed: 0, added: 0 }, status: "measured",
  });
  const res = run(NONE_NEW, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).affected, 0);
});

test("empty input and slices with no comparison are unmeasured, never counted as success", () => {
  for (const slices of [[], [SHARED.slices[2]], [{ issue: 9202, slice: "a", before: "gone.tap", after: "gone-too.tap" }]]) {
    const { dir } = save(slices, { "s3-before.tap": PASSING });
    const r = countSliceSkips({ slices }, dir);
    assert.equal(r.status, "unmeasured");
    assert.equal(r.compared, 0);
    assert.equal(r.unaffected, 0);
  }
  const res = run({ slices: [], runs: {} }, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).status, "unmeasured");
  assert.match(run({ slices: [], runs: {} }).stdout, /unmeasured/);
});

test("a deleted test is not a skip", () => {
  const slices = [{ issue: 9203, slice: 1, before: "b.tap", after: "a.tap" }];
  const { dir } = save(slices, { "b.tap": PASSING, "a.tap": tap(["adds an item"]) });
  const r = countSliceSkips({ slices }, dir);
  assert.equal(r.affected, 0);
  assert.equal(r.tests.removed, 1);
});

test("bad input exits 2 with a field path, never a value", () => {
  const cases = [
    [{ slices: [{ issue: 9204, slice: 1, before: "b.tap", after: "a.tap" }], runs: { "b.tap": "no tests here\n", "a.tap": PASSING } }, /slices\[0\]\.before: no TAP test lines/],
    [{ slices: [{ issue: 0, slice: 1 }], runs: {} }, /slices\[0\]\.issue/],
    [{ slices: [{ issue: 9204, slice: 1, before: 7 }], runs: {} }, /slices\[0\]\.before: expected a TAP file path or null/],
    [{ slices: [{ issue: 9204, slice: 1 }, { issue: 9204, slice: 1 }], runs: {} }, /slices\[1\]\.slice: duplicate/],
    [{ slices: "{not json", runs: {} }, /not valid JSON/],
  ];
  for (const [example, reason] of cases) {
    const res = run(example);
    assert.equal(res.status, 2);
    assert.match(res.stderr, reason);
    assert.ok(!res.stderr.includes("9204"));
  }
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});

test("the report holds counts only, never issue numbers, paths or test names", () => {
  for (const args of [[], ["--json"]]) {
    const res = run(SHARED, args);
    assert.equal(res.status, 0, res.stderr);
    for (const text of ["9201", ".tap", "charges tax", "adds an item"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});
