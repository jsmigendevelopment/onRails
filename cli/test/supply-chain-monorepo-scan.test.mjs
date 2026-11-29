// #883 (part of #863, #860, #838; item 5 of #847), the monorepo-expo pack: `pnpm check` runs the suspicious-code scan and the
// install-script scan over the whole repo, by running the web app's own scanner (apps/web/scripts) through
// scripts/check-web-scan.mjs. Fixtures are inert, never run, and live in the kit scan's excluded fixture folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { CHECK_FILES } from "../../.agents/skills/coordinate/scripts/agent-files.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const STACKS = join(ROOT, "stacks");
const WEB_SCRIPTS = join(STACKS, "tanstack-start", "scripts");
const FIXTURES = join(ROOT, "cli", "test", "fixtures", "suspicious-code");
const INSTALL_FIXTURES = join(FIXTURES, "install-scripts");
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");
const pkg = (pack) => JSON.parse(read("stacks", pack, "package.json"));
const run = (script, args, cwd) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env: safeEnv() });
/** The findings a scan printed, as "file:line: rule". */
const found = (err) => [...err.matchAll(/^(\S+:\d+: \S+):/gm)].map((m) => m[1]);

/** Installs a fixture package into `dir/node_modules`, the way install-script-scan.test.mjs does. */
function install(dir, fixture) {
  const name = JSON.parse(readFileSync(join(INSTALL_FIXTURES, fixture, "manifest.json"), "utf8")).name;
  const dest = join(dir, "node_modules", name);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(INSTALL_FIXTURES, fixture), dest, { recursive: true });
  renameSync(join(dest, "manifest.json"), join(dest, "package.json"));
}

// The monorepo, built the way slice 0 builds it: the pack, with the web pack's scripts at apps/web.
function monorepo({ withWeb = true } = {}) {
  const dir = tmp("onrails-monorepo-scan-");
  cpSync(join(STACKS, "monorepo-expo"), dir, { recursive: true });
  if (withWeb) {
    cpSync(WEB_SCRIPTS, join(dir, "apps", "web", "scripts"), { recursive: true });
    writeFileSync(join(dir, "apps", "web", "package.json"), JSON.stringify({ name: "web", scripts: { "check:install-scripts": "node scripts/check-install-scripts.ts --allow @demo/decoder@0.4.0" } }));
  }
  return dir;
}
const wrapper = (dir, ...args) => run(join(dir, "scripts", "check-web-scan.mjs"), args, dir);

test("AC-847-6: WHEN the monorepo runs pnpm check THEN turbo runs both scans at the root, uncached, and build and test wait for them", () => {
  const { scripts } = pkg("monorepo-expo");
  assert.equal(scripts["check:suspicious"], "node scripts/check-web-scan.mjs check-suspicious");
  assert.match(scripts["check:install-scripts"], /^node scripts\/check-web-scan\.mjs check-install-scripts( --allow \S+)*$/);
  const tasks = scripts.check.split(" ").slice(3);
  const turbo = JSON.parse(read("stacks", "monorepo-expo", "turbo.json")).tasks;
  for (const scan of ["check:suspicious", "check:install-scripts"]) {
    assert.ok(tasks.includes(scan), `${scan} is not in: ${scripts.check}`);
    assert.deepEqual(turbo[`//#${scan}`], { cache: false }, "a security scan must never be answered from the cache");
    // Turbo runs tasks with no dependsOn in parallel, so the order in the command line proves nothing.
    for (const after of ["build", "test"]) assert.ok(turbo[after].dependsOn.includes(`//#${scan}`), `${after} does not wait for ${scan}`);
  }
});

test("AC-847-6: the wrapper is a check file for the agent-files gate, as are the web pack's check scripts", () => {
  for (const path of ["scripts/check-web-scan.mjs", "apps/web/scripts/check-suspicious.ts"]) assert.ok(CHECK_FILES.test(path), path);
});

test("AC-847-6: the .gitattributes lines mark the astro and electron scanner copies as generated, and nothing beside them", () => {
  const attr = (path) => spawnSync("git", ["check-attr", "linguist-generated", "--", path], { cwd: ROOT, encoding: "utf8", env: safeEnv() }).stdout.trim();
  for (const pack of ["astro", "electron"]) {
    for (const file of ["check-suspicious.ts", "check-install-scripts.ts", "suspicious/rules.ts"])
      assert.match(attr(`stacks/${pack}/scripts/${file}`), /linguist-generated: set$/, `${pack}/${file}`);
    assert.match(attr(`stacks/${pack}/scripts/browser.mjs`), /unspecified$/, "a hand-written script of the pack still counts");
  }
});

test("AC-847-6: WHEN code in the mobile app or a shared package decodes data and runs it THEN the monorepo scan fails", () => {
  const dir = monorepo();
  assert.equal(wrapper(dir, "check-suspicious").status, 0, "the pack and the web scripts start clean");
  for (const where of ["apps/mobile/src/lib/loader.js", "packages/contracts/src/loader.js"]) {
    const file = join(dir, where);
    writeFileSync(file, readFileSync(join(FIXTURES, "fail", "obfuscated.js")));
    const r = wrapper(dir, "check-suspicious");
    assert.equal(r.status, 1, where);
    assert.ok(found(r.stderr).includes(`${where}:3: decode-then-run`), r.stderr);
    writeFileSync(file, "export const ok = 1\n");
  }
});

test("AC-847-6: WHEN an installed package decodes data in an install script THEN the monorepo install scan fails, and the web app's own --allow list still clears what it names", () => {
  const dir = monorepo();
  install(dir, "fail/decode-then-run");
  assert.equal(wrapper(dir, "check-install-scripts").status, 0, "the web pack's list names @demo/decoder@0.4.0");
  writeFileSync(join(dir, "apps", "web", "package.json"), JSON.stringify({ name: "web", scripts: { "check:install-scripts": "node scripts/check-install-scripts.ts" } }));
  const r = wrapper(dir, "check-install-scripts");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^@demo\/decoder@0\.4\.0 install: decode-then-run/m);
  assert.equal(wrapper(dir, "check-install-scripts", "--allow", "@demo/decoder@0.4.0").status, 0, "the root's own --allow works too");
});

test("AC-847-6: WHEN the web app is not in apps/web, or the wrapper gets another name THEN it fails closed and says why", () => {
  const none = wrapper(monorepo({ withWeb: false }), "check-suspicious");
  assert.equal(none.status, 1);
  assert.match(none.stderr, /apps\/web\/scripts\/check-suspicious\.ts is missing/);
  const other = wrapper(monorepo(), "check-licenses");
  assert.equal(other.status, 2);
  assert.match(other.stderr, /Usage: node scripts\/check-web-scan\.mjs check-suspicious\|check-install-scripts/);
});
