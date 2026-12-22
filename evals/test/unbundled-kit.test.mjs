// #4174: `npm run test:evals` without the bundled kit stops at once with the one message that says what to do. The real
// script line runs in a small copy of the checkout, so this checkout's own bundle is never touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOT_BUNDLED } from "../require-kit.mjs";
import { tempDir } from "./failed-checks.mjs";

const ROOT = new URL("../../", import.meta.url);
const SCRIPT = JSON.parse(readFileSync(new URL("package.json", ROOT), "utf8")).scripts["test:evals"];

/** Runs the real test:evals line where the only eval test writes `ran`. Returns the result and whether it ran. */
function testEvals(t, { bundled }) {
  const dir = realpathSync(tempDir(t, "evals-unbundled-"));
  mkdirSync(join(dir, "evals", "test"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module", scripts: { "test:evals": SCRIPT } }));
  copyFileSync(new URL("evals/require-kit.mjs", ROOT), join(dir, "evals", "require-kit.mjs"));
  writeFileSync(join(dir, "evals", "test", "planted.test.mjs"), 'import { writeFileSync } from "node:fs";\nwriteFileSync("ran", "");\n');
  if (bundled) {
    mkdirSync(join(dir, "cli", "kit"), { recursive: true });
    writeFileSync(join(dir, "cli", "kit", "manifest.json"), "{}");
  }
  // Without the outer runner's context, so the inner one runs on its own.
  const { NODE_TEST_CONTEXT: _outer, ...env } = process.env;
  const r = spawnSync("npm", ["run", "--silent", "test:evals"], { cwd: dir, encoding: "utf8", env, shell: process.platform === "win32", timeout: 60_000 });
  return { r, ran: existsSync(join(dir, "ran")) };
}

test("#4174: WHEN the kit isn't bundled THEN test:evals prints that one message, runs no test and fails", (t) => {
  const { r, ran } = testEvals(t, { bundled: false });
  assert.notEqual(r.status, 0);
  assert.equal(`${r.stdout}${r.stderr}`.trim(), NOT_BUNDLED);
  assert.equal(ran, false, "no eval test ran");
});

test("#4174: WHEN the kit is bundled THEN test:evals runs the eval tests", (t) => {
  const { r, ran } = testEvals(t, { bundled: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(ran, true, "the eval test ran");
});
