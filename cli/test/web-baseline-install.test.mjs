// #3619 slice 4, AC-4: the web pack installed from the bundled kit, with no overrides, carries the compiler baseline,
// the boundary factory and the licence evaluator with its corpus, and its existing commands still reach them. Paths
// resolve inside the installed project (no checkout path), so a stale cli/kit (run `npm --prefix cli run bundle`), a
// file left out of the bundle or a config that only works in the source checkout fails here. With the pack's
// dependencies installed, the installed configs are loaded and run with the source pack's node_modules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { addPack } from "../src/add.mjs";
import { tmp } from "./helpers.mjs";
import { NO_DEPS, packDeps, PACK, readJsonc, resolveTsconfig } from "./web-baseline-fixtures.mjs";

const FILES = ["tsconfig.base.json", "tsconfig.json", "tsconfig.app.json", "tsconfig.node.json", "eslint-boundaries.js",
  "eslint.config.js", "scripts/check-licenses.ts", "scripts/licenses/spdx.ts", "scripts/licenses/spdx.test.ts",
  "scripts/licenses/spdx-vectors.json"];
const COMMANDS = ["lint", "typecheck", "check:licenses", "check:merge", "test"];

function install() {
  const dir = tmp("onrails-web-baseline-");
  assert.equal(addPack("tanstack-start", dir, { log: () => {} }), 0);
  return dir;
}

const scripts = (dir) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts;

test("AC-4: WHEN the existing web pack is installed without overrides THEN its compiler, lint and dependency checks still run through the existing commands", async () => {
  const dir = install();
  for (const path of FILES) {
    assert.ok(existsSync(join(dir, path)), `${path} is installed`);
    assert.equal(readFileSync(join(dir, path), "utf8"), readFileSync(join(PACK, path), "utf8"), `${path} matches the source (stale cli/kit? run npm --prefix cli run bundle)`);
  }
  for (const name of COMMANDS) assert.equal(scripts(dir)[name], scripts(PACK)[name], `pnpm ${name} is unchanged`);
  assert.match(scripts(dir).typecheck, /tsc -p tsconfig\.app\.json && tsc -p tsconfig\.node\.json/);
  assert.match(scripts(dir)["check:licenses"], /scripts\/check-licenses\.ts/);
  for (const project of ["app", "node"]) {
    const file = join(dir, `tsconfig.${project}.json`);
    assert.equal(readJsonc(file).extends, "./tsconfig.base.json", "the baseline is found next to the project file");
    assert.equal(resolveTsconfig(file).compilerOptions.strict, true, `tsconfig.${project}.json is strict once installed`);
  }
  const boundaries = readFileSync(join(dir, "eslint-boundaries.js"), "utf8");
  assert.doesNotMatch(boundaries, /^\s*import\s/m, "the boundary factory stands alone in the project");
  const { boundaryConfig } = await import(pathToFileURL(join(dir, "eslint-boundaries.js")).href);
  assert.ok(boundaryConfig().settings["boundaries/elements"].some((e) => e.type === "app-server"), "the installed default is the full-stack app");
  assert.match(readFileSync(join(dir, "scripts/check-licenses.ts"), "utf8"), /from '\.\/licenses\/spdx\.ts'/);
});

test("AC-4: WHEN the installed pack loads its configs with its dependencies THEN tsc, ESLint and the licence tests run from the project", { skip: packDeps ? false : NO_DEPS }, async () => {
  const dir = install();
  symlinkSync(join(PACK, "node_modules"), join(dir, "node_modules"), "dir");
  const tsc = join(dir, "node_modules/typescript/bin/tsc");
  for (const project of ["tsconfig.app.json", "tsconfig.node.json"]) {
    const show = (cwd) => spawnSync(process.execPath, [tsc, "-p", project, "--showConfig"], { cwd, encoding: "utf8" });
    const [installed, source] = [show(dir), show(PACK)];
    assert.equal(installed.status, 0, installed.stderr || installed.stdout);
    assert.deepEqual(JSON.parse(installed.stdout).compilerOptions, JSON.parse(source.stdout).compilerOptions, `${project} resolves as in the source`);
  }
  const pick = (config) => config.find((c) => c.plugins?.boundaries);
  const [installedConfig, sourceConfig] = await Promise.all([dir, PACK].map(async (d) => (await import(pathToFileURL(join(d, "eslint.config.js")).href)).default));
  assert.deepEqual(pick(installedConfig).rules, pick(sourceConfig).rules, "the installed lint boundary rule is the source's");
  assert.deepEqual(pick(installedConfig).settings["boundaries/elements"], pick(sourceConfig).settings["boundaries/elements"]);
  const vitest = spawnSync(process.execPath, [join(dir, "node_modules/vitest/vitest.mjs"), "run", "scripts/licenses/spdx.test.ts"], { cwd: dir, encoding: "utf8" });
  assert.equal(vitest.status, 0, `${vitest.stdout}${vitest.stderr}`);
});
