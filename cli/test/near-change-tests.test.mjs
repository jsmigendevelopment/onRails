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
  const writing = read(".agents/skills/writing-for-agents/SKILL.md");
  const kit = writing.split("## Edit in `.agents/skills`, then sync")[1].split("\n## Test it")[0];
  assert.match(kit, /near-change checks in `build` step 10/);
  assert.doesNotMatch(kit, /npm\s+(?:--prefix cli\s+)?(?:run\s+)?test\b/);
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
  assert.match(merge, /check the merged `CHANGELOG\.md` once[\s\S]*send the new head through step 6 for review[\s\S]*\*\*Kit full gate\.\*\*/);
  assert.match(merge, /Finish every edit to the head before this gate/);
  assert.match(merge, /insights\.mjs carry --pr[^\n]*exit 1[^\n]*fresh `pr-review`[\s\S]*\*\*Kit full gate\.\*\*[\s\S]*--match-head-commit <sha>/);
});

test("coordinate step 8 runs the full check on main's own commit", () => {
  const coordinate = read(".agents/skills/coordinate/SKILL.md");
  const checkMain = coordinate.split("\n8. ")[1].split("\n9. ")[0];
  assert.match(checkMain, /In it, run the install and `check` as in 6\.1\.3\. Write the result to the `Main's checks:` line/);
});

test("the kit stack assigns the exact-head checks and verdict to the coordinator", () => {
  assert.match(read("docs/stack.md"), /^- \*\*Checks:\*\* the coordinator runs .*on the exact head commit and posts the `Checks:` comment$/m);
});

async function run(cwd, command, ...args) {
  const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const [status] = await once(child, "close");
  assert.equal(status, 0, stderr);
  return stdout.trimEnd();
}

async function select(cwd, ...changed) {
  return (await run(cwd, process.execPath, script, ...changed)).split("\n").filter(Boolean);
}

test("AC-994-3: the selector finds the plugin check imported through a path constant", async () => {
  const selected = await select(fileURLToPath(root), "cli/scripts/plugin-check.mjs");
  assert.ok(selected.includes("cli/test/plugin-validate.test.mjs"), selected.join("\n"));
});

test("AC-994-3: a roles script change selects both tests with repo-built imports", async () => {
  const selected = await select(fileURLToPath(root), ".agents/skills/routing/scripts/roles.mjs");
  for (const file of ["routing-roles", "review-cap-escalation"]) {
    assert.ok(selected.includes(`cli/test/${file}.test.mjs`), `missing ${file}`);
  }
});

test("AC-994-3: an identity profile change selects tests that import preflight", async () => {
  const selected = await select(fileURLToPath(root), "cli/src/identity-profile.mjs");
  for (const file of ["preflight", "preflight-read"]) {
    assert.ok(selected.includes(`cli/test/${file}.test.mjs`), `missing ${file}`);
  }
});

test("AC-994-3: computed dependencies always select their tests without executing them", async () => {
  const cwd = tmp("onrails-near-change-");
  const fixture = {
    "cli/src/wrapper.mjs": "await import(new URL('./target.mjs', realpathSync(base)));",
    "cli/test/import.test.mjs": "await import(path);",
    "cli/test/require.test.mjs": "require(buildPath());",
    "cli/test/helper.test.mjs": "const path = repo('cli/src/target.mjs');",
    "cli/test/transitive.test.mjs": "import '../src/wrapper.mjs';",
    "cli/test/url.test.mjs": "const path = new URL(name, import.meta.url);",
    "cli/test/unrelated.test.mjs": "// require(buildPath());",
  };
  for (const [path, source] of Object.entries(fixture)) {
    put(cwd, path, `throw new Error('selector ran ${path}');\n${source}\n`);
  }
  assert.deepEqual(await select(cwd, "README.md"), [
    "cli/test/helper.test.mjs",
    "cli/test/import.test.mjs",
    "cli/test/require.test.mjs",
    "cli/test/transitive.test.mjs",
    "cli/test/url.test.mjs",
  ]);
});

test("AC-994-3: the selector finds imports of URL expressions and local constants", async () => {
  const cwd = tmp("onrails-near-change-");
  const changed = "cli/src/target.mjs";
  put(cwd, changed, "");
  put(cwd, "cli/test/dynamic.test.mjs", [
    'const path = "../src/target.mjs";',
    'await import(path);',
  ].join("\n"));
  put(cwd, "cli/test/url.test.mjs", 'await import(new URL("../src/target.mjs", import.meta.url));\n');
  put(cwd, "cli/test/url-constant.test.mjs", [
    'const url = new URL("../src/target.mjs", import.meta.url);',
    'await import(url);',
  ].join("\n"));
  put(cwd, "cli/test/file-url.test.mjs", [
    'const path = fileURLToPath(new URL("../src/target.mjs", import.meta.url));',
    'await import(path);',
  ].join("\n"));
  put(cwd, "cli/test/resolved-path.test.mjs", [
    'const here = dirname(fileURLToPath(import.meta.url));',
    'const path = resolve(here, "../src/target.mjs");',
    'await import(pathToFileURL(path).href);',
  ].join("\n"));
  put(cwd, "cli/test/unrelated.test.mjs", '// await import(new URL("../src/target.mjs", import.meta.url));\n');
  assert.deepEqual(await select(cwd, changed), [
    "cli/test/dynamic.test.mjs",
    "cli/test/file-url.test.mjs",
    "cli/test/resolved-path.test.mjs",
    "cli/test/url-constant.test.mjs",
    "cli/test/url.test.mjs",
  ]);
});

test("AC-994-3: the selector finds the show-it-early eval when its fixture changes", async () => {
  const selected = await select(fileURLToPath(root), "evals/scenarios/show-it-early/fixture.mjs");
  assert.ok(selected.includes("evals/test/show-it-early.test.mjs"), selected.join("\n"));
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

  await run(cwd, "git", "init", "-q");
  await run(cwd, "git", "add", ".");
  const base = await run(cwd, "git", "write-tree");
  put(cwd, changed, "export const count = 2;\n");
  put(cwd, edited, "");

  const expected = [
    "cli/test/cycle.test.mjs",
    "cli/test/direct.test.mjs",
    edited,
    "cli/test/through wrapper.test.mjs",
  ].join("\n");
  assert.equal(await run(cwd, process.execPath, script, changed, edited), expected);
  assert.equal(await run(cwd, process.execPath, script, "--base", base), expected);
  assert.equal(await run(cwd, process.execPath, script, "README.md"), "");
  rmSync(join(cwd, changed));
  assert.equal(await run(cwd, process.execPath, script, "--base", base), expected);
});
