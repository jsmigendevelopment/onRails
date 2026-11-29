// #883 (part of #863, #860, #838; item 5 of #847): the suspicious-code scan and the install-script scan in the astro and
// electron packs, which carry copies of the TanStack Start pack's scanner (COPIES, so a rule added there reaches them).
// The monorepo-expo pack is in supply-chain-monorepo-scan.test.mjs.
// Fixtures are inert, never run, and live in the kit scan's excluded fixture folders. Every address is example.invalid.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { COPIES } from "../../scripts/sync-copies.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const STACKS = join(ROOT, "stacks");
const WEB_SCRIPTS = join(STACKS, "tanstack-start", "scripts");
const FIXTURES = join(ROOT, "cli", "test", "fixtures", "suspicious-code");
const INSTALL_FIXTURES = join(FIXTURES, "install-scripts");
const COPIED_PACKS = ["astro", "electron"];
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");
const pkg = (pack, ...parts) => JSON.parse(read("stacks", pack, ...parts, "package.json"));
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

for (const pack of COPIED_PACKS) {
  const dir = join(STACKS, pack);
  const scripts = join(dir, "scripts");

  test(`AC-847-6: WHEN the ${pack} pack runs pnpm check THEN it runs both scans, before the tests and the build`, () => {
    const { scripts: s } = pkg(pack);
    assert.match(s["check:suspicious"], /^node scripts\/check-suspicious\.ts$/);
    assert.match(s["check:install-scripts"], /^node scripts\/check-install-scripts\.ts( --allow \S+)*$/);
    const order = s.check.split(" && ").map((step) => step.replace(/^pnpm (run )?/, ""));
    for (const scan of ["check:suspicious", "check:install-scripts"]) {
      assert.ok(order.includes(scan), `${pack}: check does not run ${scan}`);
      assert.ok(order.indexOf(scan) < order.indexOf("build"), `${pack}: ${scan} runs after the build`);
    }
  });

  test(`AC-847-6: WHEN a decode-then-run fixture is scanned with the ${pack} pack's own script THEN it fails, and the clean one passes`, () => {
    const bad = run(join(scripts, "check-suspicious.ts"), [join(FIXTURES, "fail")], ROOT);
    assert.equal(bad.status, 1);
    assert.ok(found(bad.stderr).includes("obfuscated.js:3: decode-then-run"), bad.stderr);
    assert.equal(run(join(scripts, "check-suspicious.ts"), [join(FIXTURES, "ok")], ROOT).status, 0);
    const dropped = tmp("onrails-pack-scan-");
    install(dropped, "fail/decode-then-run");
    const installed = run(join(scripts, "check-install-scripts.ts"), [dropped], ROOT);
    assert.equal(installed.status, 1);
    assert.match(installed.stderr, /^@demo\/decoder@0\.4\.0 install: decode-then-run/m);
  });

  test(`AC-847-6: the ${pack} pack's own files pass its scan, from the pack folder, with no allow comment`, () => {
    const r = run(join(scripts, "check-suspicious.ts"), [], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /, 0 allowed with a review link\./);
    assert.match(run(join(scripts, "check-install-scripts.ts"), [], dir).stdout, /no node_modules to scan/);
  });

  test(`AC-847-6: every file of the TanStack scanner has a ${pack} copy in COPIES, so a rule added there reaches this pack`, () => {
    const masters = [...readdirSync(WEB_SCRIPTS).filter((f) => /^check-(suspicious|install-scripts)\.ts$/.test(f)),
      ...readdirSync(join(WEB_SCRIPTS, "suspicious")).map((f) => join("suspicious", f))];
    assert.ok(masters.length >= 10, masters.join(", "));
    const pairs = new Set(COPIES.map(([from, to]) => `${from} ${to}`));
    for (const file of masters) {
      const pair = `${join("stacks", "tanstack-start", "scripts", file)} ${join("stacks", pack, "scripts", file)}`;
      assert.ok(pairs.has(pair), `no COPIES entry: ${pair}`);
    }
    // Prettier would rewrite a copy in this pack's style, and a reformatted copy no longer matches its master.
    const ignore = read("stacks", pack, ".prettierignore").split("\n");
    for (const path of ["scripts/check-suspicious.ts", "scripts/check-install-scripts.ts", "scripts/suspicious"])
      assert.ok(ignore.includes(path), `${pack}/.prettierignore does not skip ${path}`);
  });
}
