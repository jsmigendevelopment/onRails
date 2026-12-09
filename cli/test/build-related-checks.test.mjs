// #1729: the builder runs `check:related` where the project has one, and the gate makes the one full run. These tests
// pin `build` step 10, the check contract row, the TanStack Start pack's two scripts, and that every copy matches.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const between = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));

test("AC-1729-1: WHEN build step 10 is read THEN it runs check:related where the project has one, else every check, and the gate makes the one full run", () => {
  const step = between(read(".agents/skills/build/SKILL.md"), "\n10. ", "\n11. ");
  const expected =
    '\n10. **Run the checks.** The project has a `check:related` command in "Commands that work here" in `AGENTS.md` or in `package.json`? ' +
    "Run it: lint, typecheck, the boundary check, build, and only the tests related to your change. " +
    "Else run every check: lint, typecheck, the boundary check, tests and build. All of it must pass. " +
    "The gate makes the one full run (`coordinate` 6.1). Step 12 says how to run them so they leave evidence.";
  assert.equal(step, expected);
});

test("AC-1729-2: WHEN the check contract in AGENTS.md is read THEN it holds the optional check:related row, and every other row is unchanged", () => {
  const contract = between(read("AGENTS.md"), "## The check contract", "\n\n<sub>");
  const rows = contract.split("\n").filter((line) => line.startsWith("| `"));
  assert.deepEqual(rows, [
    "| `check` | lint, typecheck, test and build, in order |",
    "| `check:related` | optional: `check` with only the tests related to the change, for the builder. Without it, the builder runs `check` |",
    "| `lint` | the linter, including the boundary check |",
    "| `typecheck` | the type checker |",
    "| `test` | unit tests for every slice so far |",
    "| `test:e2e` | the `auto` acceptance checks, run end to end the way a user would: a real browser for web, a simulator or device for mobile, the built app for desktop |",
    "| `build` | the production build |",
  ]);
});

test("AC-1729-3: WHEN the TanStack Start pack's check:related is compared with its check THEN they differ only in pnpm test:related for pnpm test", () => {
  const { scripts } = JSON.parse(read("stacks/tanstack-start/package.json"));
  assert.equal(scripts["test:related"], "vitest run --changed origin/main");
  assert.equal(typeof scripts["check:related"], "string", "the pack has a check:related script");
  const check = scripts.check.split(" && ");
  const related = scripts["check:related"].split(" && ");
  assert.equal(related.length, check.length, "the same number of parts");
  const differ = check.map((part, i) => i).filter((i) => check[i] !== related[i]);
  assert.deepEqual(differ, [check.indexOf("pnpm test")], "only the test part differs");
  assert.equal(related[differ[0]], "pnpm test:related");
});

test("AC-1729-5: WHEN the skills are synced and the bundle is checked THEN every copy matches", () => {
  for (const script of ["scripts/sync-skills.mjs", "cli/scripts/bundle.mjs"]) {
    const r = spawnSync(process.execPath, [join(root, script), "--check"], { cwd: root, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, `${script}: ${r.stdout}${r.stderr}`);
  }
});
