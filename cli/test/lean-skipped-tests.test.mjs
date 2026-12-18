// #2565: scripts/lean/skipped-tests.mjs finds tests that became skipped by comparing the same named tests in two
// Node runs, apart from skips that were already there and from deleted tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { compareRuns, parseTap } from "../../scripts/lean/skipped-tests.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/skipped-tests.mjs", import.meta.url));
const FIXTURES = fileURLToPath(new URL("fixtures/lean-skipped-tests", import.meta.url));

/** The TAP output of a real Node run of one fixture suite, written to a temp file. */
function tapOf(which) {
  const env = safeEnv({ NODE_TEST_CONTEXT: undefined }); // with it set, the child reports to this runner instead of printing TAP
  const res = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "suite.mjs"], { cwd: join(FIXTURES, which), env, encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  const file = join(tmp("onrails-lean-skipped-"), `${which}.tap`);
  writeFileSync(file, res.stdout);
  return file;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { env: safeEnv(), encoding: "utf8" });

test("AC-2565-1: a newly skipped test is found alone, not the skip that was already there", () => {
  const before = tapOf("before");
  const after = tapOf("after");
  const r = compareRuns(parseTap(readFileSync(before, "utf8")), parseTap(readFileSync(after, "utf8")));
  assert.deepEqual(r.newlySkipped, ["saves > keeps working"]);
  assert.deepEqual(r.stillSkipped, ["saves > flaky on Windows"]);
  assert.deepEqual(r.removed, ["gets deleted"]);
  assert.deepEqual(r.added, ["brand new"]);

  const res = run(["--json", "--before", before, "--after", after]);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), { status: "measured", compared: 4, newlySkipped: 1, stillSkipped: 1, removed: 1, added: 1 });
});

test("the report holds counts only, never a test name or path", () => {
  const before = tapOf("before");
  const res = run(["--before", before, "--after", tapOf("after")]);
  assert.equal(res.status, 0, res.stderr);
  for (const text of ["keeps working", "flaky", "gets deleted", "brand new", "saves", before, "onrails-lean"]) {
    assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
  assert.match(res.stdout, /newly skipped: 1\n/);
});

test("a missing window is unmeasured, not zero", () => {
  const res = run(["--json", "--before", tapOf("before"), "--after", "/nowhere/after.tap"]);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), { status: "unmeasured", missing: ["after"] });
  assert.deepEqual(JSON.parse(run(["--json"]).stdout), { status: "unmeasured", missing: ["before", "after"] });
});

test("input with no TAP test lines and unknown flags fail with exit 2", () => {
  const file = join(tmp("onrails-lean-skipped-"), "spec.txt");
  writeFileSync(file, "✔ keeps working (0.5ms)\n");
  assert.equal(run(["--before", file, "--after", file]).status, 2);
  assert.equal(run(["--bogus"]).status, 2);
});

test("TODO, failures, escaped # and repeated names are read as Node writes them", () => {
  const tests = parseTap("ok 1 - a \\# b # TODO later\nnot ok 2 - c\nok 3 - c\nok 4 - d # skip lower\n");
  assert.deepEqual([...tests], [["a # b", "todo"], ["c", "fail"], ["c #2", "pass"], ["d", "skip"]]);
});
