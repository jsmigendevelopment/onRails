// #3341 slice 2 (M1): the offline example scripts/lean/examples/m1-scope-move, run through the real
// scripts/lean/removed-tests.mjs CLI. One named test moves to another file and a second disappears: only the
// disappeared title is removed. The expected result is written out here from the example's design, not read from the
// tool, so a wrong count cannot hide behind a zero exit code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/removed-tests.mjs";
const BASE = "scripts/lean/examples/m1-scope-move/base";
const HEAD = "scripts/lean/examples/m1-scope-move/head";
const EXPECTED_TEXT = "tests at base 2, at head 1, removed 1, moved 1\n  removed: rounds the total (cart.test.txt)\n";

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3341-2: one test moves between files and a second disappears: only the disappeared title is removed", () => {
  const r = run("--json", BASE, HEAD);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {
    measured: true,
    base: 2,
    head: 1,
    removed: [{ title: "rounds the total", file: "cart.test.txt" }],
    moved: 1,
  });
});

test("AC-3341-2: the copyable command from the repo root prints the worked result in the example folder", () => {
  const r = run(BASE, HEAD);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED_TEXT);
  assert.doesNotMatch(r.stdout, /removed: applies a coupon/);
  assert.equal(readFileSync(join(REPO, "scripts/lean/examples/m1-scope-move/expected.txt"), "utf8"), EXPECTED_TEXT);
  const readme = readFileSync(join(REPO, "scripts/lean/examples/m1-scope-move/README.md"), "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} ${BASE} ${HEAD}`), "README shows the exact command");
  assert.ok(readme.includes(EXPECTED_TEXT.trimEnd()), "README shows the exact expected output");
});
