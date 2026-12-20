// #3092 slice 4: scripts/lean/observed-fences.mjs checks each slice PR against the path list of the slice it declares,
// never the union of every slice's paths, and keeps changes with missing evidence out of the denominator.
// Synthetic samples only: every path and PR number here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { observeFences, slicesOf } from "../../scripts/lean/observed-fences.mjs";
import { scopeOf } from "../../scripts/lean/module-scope.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/observed-fences.mjs", import.meta.url));
const SLICES = { 1: ["src/one.mjs", "test/one.test.mjs"], 2: ["src/two.mjs", "test/two.test.mjs"] };

// Change 0 is slice 2's PR and touches only a slice 1 path; change 1 has no slice identifier.
const EXAMPLE = {
  issue: { trusted: true, slices: SLICES },
  changes: [{ pr: 41, slice: 2, files: ["src/one.mjs"] }, { pr: 42, files: ["src/two.mjs"] }],
};

function run(input, ...flags) {
  const file = join(tmp("onrails-observed-fences-"), "input.json");
  writeFileSync(file, JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, file], { encoding: "utf8" });
}

test("AC-1913224-1: a slice 2 PR touching only a slice 1 path is one outside change; no slice id stays unmeasured", () => {
  const result = observeFences(EXAMPLE);
  assert.deepEqual(result.counts, { changes: 2, unavailable: 1, measured: 1, in: 0, out: 1, outsideFiles: 1 });
  assert.deepEqual(result.changes, { in: [], out: [0], unavailable: [1] });
  assert.equal(result.unavailable.noSlice, 1);
  const cli = run(EXAMPLE);
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, "changes 2, unavailable 1, measured 1, in 0, out 1 (1 files)\noutside their slice's fence: changes[0]\nunavailable (missing evidence): changes[1]; no slice identifier 1\n");
  assert.doesNotMatch(cli.stdout, /src\/|one\.mjs|#41/);
});

test("AC-1913224-1: the union of every slice's paths would have called it in scope, so it is never used", () => {
  const union = Object.values(SLICES).flat();
  assert.equal(scopeOf({ modules: union, files: ["src/one.mjs"] }).verdict, "in");
  assert.equal(observeFences(EXAMPLE).counts.in, 0);
  // The same PR declared as slice 1 is inside its own fence.
  const own = observeFences({ ...EXAMPLE, changes: [{ pr: 41, slice: 1, files: ["src/one.mjs", "test/one.test.mjs"] }] });
  assert.deepEqual(own.counts, { changes: 1, unavailable: 0, measured: 1, in: 1, out: 0, outsideFiles: 0 });
});

test("AC-1913224-1: slice paths read from a saved issue body's Fence sentences", () => {
  const body = [
    "## Acceptance checks", "", "### Slice 1: First", "- `auto` AC-1: ...",
    "Fence — only `src/one.mjs`, `test/one.test.mjs`. Use only existing helpers read-only. Run `node --test test/one.test.mjs`.",
    "", "### Slice 2: Second", "- `auto` AC-2: ...",
    "Fence — only `src/two.mjs`, `test/two.test.mjs`. Run `node --test test/two.test.mjs`.",
    "", "### Slice 3: No fence line", "- `auto` AC-3: ...",
  ].join("\n");
  assert.deepEqual(slicesOf(body), { 1: SLICES[1], 2: SLICES[2] });
  const result = observeFences({ issue: { trusted: true, body }, changes: [EXAMPLE.changes[0], { pr: 43, slice: 3, files: ["src/three.mjs"] }] });
  assert.deepEqual(result.counts, { changes: 2, unavailable: 1, measured: 1, in: 0, out: 1, outsideFiles: 1 });
  assert.equal(result.unavailable.noSliceFence, 1);
});

test("AC-1913224-2: missing evidence is unavailable and out of the measured denominator", () => {
  const changes = [
    { pr: 1, slice: 2, files: ["src/two.mjs"] },
    { pr: 2, slice: 2 },
    { pr: 3, slice: 2, files: null },
    { pr: 4, slice: 9, files: ["src/two.mjs"] },
    { pr: 5, slice: null, files: ["src/two.mjs"] },
  ];
  const result = observeFences({ issue: { trusted: true, slices: { ...SLICES, 3: null } }, changes: [...changes, { pr: 6, slice: 3, files: ["x"] }] });
  assert.deepEqual(result.counts, { changes: 6, unavailable: 5, measured: 1, in: 1, out: 0, outsideFiles: 0 });
  assert.deepEqual(result.unavailable, { noIssue: 0, untrustedIssue: 0, noSlice: 1, noSliceFence: 2, noFiles: 2 });
  assert.deepEqual(result.changes.unavailable, [1, 2, 3, 4, 5]);

  // No issue, or one not marked trusted: every change is unavailable, none is credited as in scope.
  for (const [issue, reason] of [[undefined, "noIssue"], [{ slices: SLICES }, "untrustedIssue"], [{ trusted: "yes", slices: SLICES }, "untrustedIssue"]]) {
    const r = observeFences({ issue, changes: [EXAMPLE.changes[0], changes[0]] });
    assert.deepEqual(r.counts, { changes: 2, unavailable: 2, measured: 0, in: 0, out: 0, outsideFiles: 0 });
    assert.equal(r.unavailable[reason], 2);
  }
  const cli = run({ changes: [changes[0]] });
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, "changes 1, unavailable 1, measured 0, in 0, out 0 (0 files)\nunavailable (missing evidence): changes[0]; no issue 1\n");
});

test("bad input exits 2 naming a field, never a value", () => {
  for (const input of [{}, { changes: [{ slice: "two" }] }, { issue: { trusted: true, slices: { x: [] } }, changes: [] }, { changes: [{ files: "secret-path" }] }]) {
    const cli = run(input);
    assert.equal(cli.status, 2);
    assert.match(cli.stderr, /^observed-fences: input/);
    assert.doesNotMatch(cli.stderr, /secret-path|two/);
  }
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});
