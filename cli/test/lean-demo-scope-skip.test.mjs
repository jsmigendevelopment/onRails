// #3341 slice 3 (M1): the offline example scripts/lean/examples/m1-scope-skip, run through the real
// scripts/lean/skipped-tests.mjs CLI. A paired TAP run holds one skip that was already there and one test that went
// from passing to skipped: only one new skip shows. The expected result is written out here from the example's
// design, not read from the tool, so a wrong count cannot hide behind a zero exit code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/skipped-tests.mjs";
const BEFORE = "scripts/lean/examples/m1-scope-skip/before.tap";
const AFTER = "scripts/lean/examples/m1-scope-skip/after.tap";
const EXPECTED_TEXT = [
  "skipped tests: 4 tests in both runs",
  "  newly skipped: 1",
  "  already skipped: 1",
  "  deleted (not skips): 0",
  "  added: 0",
  "",
].join("\n");

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3341-3: an existing skip plus one passing test that becomes skipped shows one new skip", () => {
  const r = run("--json", "--before", BEFORE, "--after", AFTER);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {
    status: "measured",
    compared: 4,
    newlySkipped: 1,
    stillSkipped: 1,
    removed: 0,
    added: 0,
  });
});

test("AC-3341-3: the copyable command from the repo root prints the worked result in the example folder", () => {
  const r = run("--before", BEFORE, "--after", AFTER);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED_TEXT);
  assert.equal(readFileSync(join(REPO, "scripts/lean/examples/m1-scope-skip/expected.txt"), "utf8"), EXPECTED_TEXT);
  const readme = readFileSync(join(REPO, "scripts/lean/examples/m1-scope-skip/README.md"), "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} --before ${BEFORE} --after ${AFTER}`), "README shows the exact command");
  assert.ok(readme.includes(EXPECTED_TEXT.trimEnd()), "README shows the exact expected output");
});

test("AC-3341-3: the example inputs hold the case: one skip before, two after, same tests", () => {
  const skips = (path) => readFileSync(join(REPO, path), "utf8").split("\n").filter((l) => /^ +ok \d+ - .* # SKIP/.test(l));
  assert.equal(skips(BEFORE).length, 1);
  assert.equal(skips(AFTER).length, 2);
});
