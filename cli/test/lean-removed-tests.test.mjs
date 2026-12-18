// Tests for scripts/lean/removed-tests.mjs (#2564): tests a change removes, by title, across two local snapshots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compareSnapshots, compareTests, format, titlesIn } from "../../scripts/lean/removed-tests.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/removed-tests.mjs", import.meta.url));
const jsTests = (...titles) => titles.map((t) => `test("${t}", () => {});\n`).join("");

/** A base snapshot with two named tests in one file, and a head where one survives, moved to another file. */
function movedSurvivor() {
  const dir = tmp("onrails-removed-");
  put(dir, "base/cli/test/a.test.mjs", jsTests("keeps the draft", "saves the row"));
  put(dir, "head/cli/test/a.test.mjs", "// emptied: its survivor moved to b.test.mjs\n");
  put(dir, "head/cli/test/b.test.mjs", jsTests("saves the row"));
  return dir;
}

test("AC-2564-1: two named tests before, one survives in a moved file: only the missing test is named", () => {
  const dir = movedSurvivor();
  const r = compareSnapshots(join(dir, "base"), join(dir, "head"));
  assert.deepEqual(r.removed, [{ title: "keeps the draft", file: "cli/test/a.test.mjs" }]);
  assert.equal(r.moved, 1);
  assert.equal(r.base, 2);
  assert.equal(r.head, 1);
  const text = format(r);
  assert.match(text, /removed: keeps the draft \(cli\/test\/a\.test\.mjs\)/);
  assert.doesNotMatch(text, /removed: saves the row/);
});

test("titles are read from test and it calls with any quote, and from Go test functions", () => {
  assert.deepEqual(titlesIn(`it('one', f);\ntest.only(\`two\`, f);\nit.skip("say \\"hi\\"", f);\ndescribe("group", f);\n`, "x.test.js"),
    ["one", "two", 'say \\"hi\\"']);
  assert.deepEqual(titlesIn("func TestSave(t *testing.T) {}\nfunc helper() {}\n", "row_test.go"), ["TestSave"]);
});

test("a title used twice at base and once at head counts one removal", () => {
  const t = (title, file) => ({ title, file });
  const r = compareTests([t("dup", "a.test.js"), t("dup", "a.test.js")], [t("dup", "a.test.js")]);
  assert.equal(r.removed.length, 1);
  assert.equal(r.moved, 0);
});

test("files outside the test pattern and node_modules are ignored", () => {
  const dir = tmp("onrails-removed-");
  put(dir, "base/src/app.mjs", jsTests("not a test file"));
  put(dir, "base/node_modules/pkg/x.test.js", jsTests("vendored"));
  put(dir, "head/README.md", "nothing\n");
  const r = compareSnapshots(join(dir, "base"), join(dir, "head"));
  assert.deepEqual(r.removed, []);
  assert.equal(r.base, 0);
});

test("a missing snapshot is unmeasured, never zero removals", () => {
  const dir = movedSurvivor();
  const r = compareSnapshots(join(dir, "base"), join(dir, "nowhere"));
  assert.deepEqual(r, { measured: false, missing: ["head"] });
  assert.equal(format(r), "unmeasured: no head snapshot\n");
});

test("the CLI prints the removed title, gives JSON on --json, and exits 2 on bad arguments", () => {
  const dir = movedSurvivor();
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "base"), join(dir, "head"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^tests at base 2, at head 1, removed 1, moved 1$/m);
  assert.equal(JSON.parse(run("--json", join(dir, "base"), join(dir, "head")).stdout).removed[0].title, "keeps the draft");
  assert.equal(run(join(dir, "base")).status, 2);
});
