import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "./child.mjs";
import { put, tmp } from "./helpers.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const script = fileURLToPath(new URL("scripts/near-change-tests.mjs", root));

test("AC-994-1: kit builders run near-change tests and the sync, bundle and version checks", () => {
  const build = read(".agents/skills/build/SKILL.md");
  const checks = build.split("10. **Run every check**")[1].split("\n11. ")[0];
  assert.match(checks, /node scripts\/near-change-tests\.mjs --base origin\/main/);
  assert.match(checks, /fix rounds/i);
  assert.match(checks, /node scripts\/sync-skills\.mjs --check/);
  assert.match(checks, /npm --prefix cli run bundle/);
  assert.match(checks, /npm --prefix cli run versions:check/);
  assert.doesNotMatch(checks, /npm\s+(?:--prefix cli\s+)?(?:run\s+)?test\b/);
});

test("AC-994-2: the coordinator runs one full kit gate on the exact head after catch-up", () => {
  const coordinate = read(".agents/skills/coordinate/SKILL.md");
  const checks = coordinate.split("1. **Local checks**")[1].split("2. **Code review.**")[0];
  const merge = coordinate.split("7. **Merge through one queue,**")[1].split("\n8. ")[0];
  assert.match(checks, /Leave the full gate and `Checks:` verdict for step 7/);
  assert.match(checks, /npm --prefix cli test/);
  assert.match(checks, /npm run test:evals/);
  assert.match(merge, /After any catch-up merge and its reviews, run step 6\.1 once on the exact head you will merge/);
  assert.match(merge, /Reuse its recorded result/);
  assert.match(merge, /Send a failure back to the builder/);
  assert.match(merge, /--match-head-commit <sha>/);
});

test("AC-994-3: the selector lists changed tests and every direct or transitive importer", async () => {
  const cwd = tmp("onrails-near-change-");
  const changed = "cli/src/shared file.mjs";
  const edited = "cli/test/edited.test.mjs";
  const files = {
    [changed]: "export const count = 1;\n",
    "cli/src/wrapper.mjs": 'import "./bridge.mjs";\n',
    "cli/src/bridge.mjs": 'import "./wrapper.mjs";\nexport * from "./shared file.mjs";\n',
    "cli/test/direct.test.mjs": 'import "../src/shared file.mjs";\n',
    "cli/test/through wrapper.test.mjs": 'await import("../src/wrapper.mjs");\n',
    "cli/test/cycle.test.mjs": 'import "../src/bridge.mjs";\n',
    "cli/test/unrelated.test.mjs": '// import "../src/shared file.mjs";\n',
  };
  for (const [path, content] of Object.entries(files)) put(cwd, path, content);

  async function run(command, ...args) {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    const [status] = await once(child, "close");
    assert.equal(status, 0, stderr);
    return stdout.trimEnd();
  }

  await run("git", "init", "-q");
  await run("git", "add", ".");
  const base = await run("git", "write-tree");
  put(cwd, changed, "export const count = 2;\n");
  put(cwd, edited, "");

  const expected = [
    "cli/test/cycle.test.mjs",
    "cli/test/direct.test.mjs",
    edited,
    "cli/test/through wrapper.test.mjs",
  ].join("\n");
  assert.equal(await run(process.execPath, script, changed, edited), expected);
  assert.equal(await run(process.execPath, script, "--base", base), expected);
  assert.equal(await run(process.execPath, script, "README.md"), "");
  rmSync(join(cwd, changed));
  assert.equal(await run(process.execPath, script, "--base", base), expected);
});
