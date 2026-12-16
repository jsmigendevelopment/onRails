// #862 (part of #860, #838): the install-script scan of the TanStack Start pack (`pnpm check:install-scripts`,
// stacks/tanstack-start/scripts/check-install-scripts.ts). It reads each installed package's install scripts as text,
// through the part 1 rules, and never runs them. The fixtures are inert and every address in them is example.invalid.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, renameSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(ROOT, "stacks", "tanstack-start", "scripts", "check-install-scripts.ts");
const FIXTURES = join(ROOT, "cli", "test", "fixtures", "suspicious-code", "install-scripts");

/** Runs the check on a folder; `{ status, out, err }`. */
function scan(root, ...flags) {
  const r = spawnSync(process.execPath, [SCRIPT, root, ...flags], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

/** The findings a run printed, as "name@version script rule" (a finding in a file the script names adds "file:line"). */
const found = (err) =>
  [...err.matchAll(/^(\S+@\S+) ([^\s:]+)(?: ([^\s:]+(?::\d+)?))?: (\S+): /gm)].map((m) => [m[1], m[2], m[3], m[4]].filter(Boolean).join(" "));

/** Copies a fixture folder in as an installed package (its `manifest.json` becomes `package.json`), and returns its folder. */
function install(root, fixture, at = `node_modules/${JSON.parse(readFileSync(join(FIXTURES, fixture, "manifest.json"), "utf8")).name}`) {
  const dest = join(root, at);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(FIXTURES, fixture), dest, { recursive: true });
  renameSync(join(dest, "manifest.json"), join(dest, "package.json"));
  return dest;
}

test("AC-847-5: WHEN a dependency's install script holds a dynamic-exec hit THEN the check fails and names the package and script", () => {
  const dir = tmp("onrails-install-scan-");
  install(dir, "fail/dynamic-exec");
  const r = scan(dir);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err), ["demo-dynamic@1.2.3 postinstall dynamic-exec"]);
});

test("AC-847-5: WHEN a dependency's install script decodes data next to code that runs it THEN the check fails with decode-then-run, for a scoped package too", () => {
  const dir = tmp("onrails-install-scan-");
  install(dir, "fail/decode-then-run");
  const r = scan(dir);
  assert.equal(r.status, 1);
  assert.ok(found(r.err).includes("@demo/decoder@0.4.0 install decode-then-run"), r.err);
});

test("AC-847-5: a download piped into a shell fails, whichever lifecycle script holds it", () => {
  const dir = tmp("onrails-install-scan-");
  install(dir, "fail/curl-pipe-sh");
  const r = scan(dir);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err), ["demo-curl@2.0.0 preinstall dynamic-exec"]);
});

test("AC-847-5: WHEN an install script runs a file of the package THEN that file is scanned too, and its line is named", () => {
  const dir = tmp("onrails-install-scan-");
  install(dir, "fail/referenced-file");
  const r = scan(dir);
  assert.equal(r.status, 1);
  const hits = found(r.err);
  assert.ok(hits.includes("demo-referenced@3.1.0 postinstall scripts/setup.js:3 dynamic-exec"), r.err);
  assert.ok(hits.includes("demo-referenced@3.1.0 postinstall scripts/setup.js:3 decode-then-run"), r.err);
});

test("AC-847-5: the output names where and why, never the script's text", () => {
  const dir = tmp("onrails-install-scan-");
  install(dir, "fail/curl-pipe-sh");
  install(dir, "fail/referenced-file");
  const r = scan(dir);
  assert.equal(r.status, 1);
  for (const text of ["example.invalid", "setup.sh", "Y29uc29sZS5sb2coMSk="]) assert.ok(!r.err.includes(text) && !r.out.includes(text), text);
});

test("AC-847-5: an allow comment inside a dependency's script clears nothing", () => {
  const dir = tmp("onrails-install-scan-");
  install(dir, "fail/allow-comment");
  const r = scan(dir);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err), ["demo-allow@1.0.0 prepare dynamic-exec"]);
});

test("AC-847-5: WHEN install scripts are ordinary THEN the check passes and counts them, and a script npm never runs on install is not read", () => {
  const dir = tmp("onrails-install-scan-");
  install(dir, "ok/plain");
  install(dir, "ok/no-scripts");
  const r = scan(dir);
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /Install-script check OK: 2 packages, 3 install scripts scanned/);
});

test("AC-847-5: WHEN --allow names the package and its exact version THEN it passes and is listed, and another version still fails", () => {
  const dir = tmp("onrails-install-scan-");
  install(dir, "fail/curl-pipe-sh");
  const r = scan(dir, "--allow", "demo-curl@2.0.0");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /allowed demo-curl@2\.0\.0 preinstall/);
  assert.equal(scan(dir, "--allow", "demo-curl@2.0.1").status, 1);
  assert.equal(scan(dir, "--allow", "demo-curl").status, 2);
  assert.equal(scan(dir, "--allow").status, 2);
});

test("AC-847-5: WHEN packages sit in a pnpm store, scoped, or nested in another package THEN each is scanned once, and a link to one is not followed twice", () => {
  const dir = tmp("onrails-install-scan-");
  const store = install(dir, "fail/decode-then-run", "node_modules/.pnpm/@demo+decoder@0.4.0/node_modules/@demo/decoder");
  mkdirSync(join(dir, "node_modules/@demo"), { recursive: true });
  symlinkSync(store, join(dir, "node_modules/@demo/decoder"), "dir");
  const holder = install(dir, "ok/no-scripts");
  install(dir, "fail/curl-pipe-sh", `${holder.slice(dir.length + 1)}/node_modules/demo-curl`);
  const r = scan(dir);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err).filter((h) => !h.endsWith("dynamic-exec")), ["@demo/decoder@0.4.0 install decode-then-run"]);
  assert.deepEqual(found(r.err).filter((h) => h.startsWith("demo-curl")), ["demo-curl@2.0.0 preinstall dynamic-exec"]);
});

test("AC-847-5: WHEN a script names a file that is a link, or climbs out of the package, THEN it fails without reading what the link points to", () => {
  const dir = tmp("onrails-install-scan-");
  const pkg = install(dir, "ok/plain");
  writeFileSync(join(dir, "outside.js"), "// outside the package\n");
  mkdirSync(join(pkg, "scripts"), { recursive: true });
  symlinkSync(join(dir, "outside.js"), join(pkg, "scripts/linked.js"));
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "demo-link", version: "1.0.0", scripts: { postinstall: "node scripts/linked.js", install: "node ../../outside.js" } }));
  const r = scan(dir);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err).sort(), ["demo-link@1.0.0 install ../../outside.js scripts-not-read", "demo-link@1.0.0 postinstall scripts/linked.js scripts-not-read"]);
});

test("AC-847-5: WHEN a manifest does not parse, or the folder has no node_modules, THEN the first fails and the second says nothing was scanned", () => {
  const dir = tmp("onrails-install-scan-");
  const none = scan(dir);
  assert.equal(none.status, 0);
  assert.match(none.out, /no node_modules/);
  mkdirSync(join(dir, "node_modules/broken"), { recursive: true });
  writeFileSync(join(dir, "node_modules/broken/package.json"), "{ not json");
  const r = scan(dir);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err), ["broken@unknown package.json scripts-not-read"]);
});

test("AC-847-5 / AC-2101-2: the pack's check and check:lowmem both run check:install-scripts, after check:suspicious, and the README lists it", () => {
  const pack = JSON.parse(readFileSync(join(ROOT, "stacks/tanstack-start/package.json"), "utf8"));
  assert.match(pack.scripts["check:install-scripts"], /^node scripts\/check-install-scripts\.ts( --allow @?[^@\s]+@[\d.]+)*$/);
  for (const name of ["check", "check:lowmem"]) assert.match(pack.scripts[name], /&& pnpm check:suspicious && pnpm check:install-scripts &&/, name);
  assert.match(readFileSync(join(ROOT, "stacks/tanstack-start/README.md"), "utf8"), /`pnpm check:install-scripts`/);
});

test("AC-847-5: every address in an install-script fixture is example.invalid or an example-org link", () => {
  for (const name of ["fail/dynamic-exec", "fail/curl-pipe-sh", "fail/allow-comment", "fail/referenced-file", "fail/referenced-file/scripts"]) {
    for (const file of ["manifest.json", "setup.js"]) {
      let text;
      try {
        text = readFileSync(join(FIXTURES, name, file), "utf8");
      } catch {
        continue;
      }
      for (const m of text.matchAll(/https?:\/\/([^/\s'")]+)(\/\S*)?/g)) {
        assert.ok(m[1] === "example.invalid" || (m[1] === "github.com" && m[2]?.startsWith("/example-org/")), `${name}/${file}: ${m[0]}`);
      }
    }
  }
});
