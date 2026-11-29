// #874 fix round 1: the other ways a manifest names a bin (an array, `directories.bin`, a name that differs only in
// case), script names that are `Object.prototype` members, `cd` / `xargs` / `find -exec`, and the config files and
// flags that point npm elsewhere. Every manifest and fixture here is inert and no address appears.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(ROOT, "stacks", "tanstack-start", "scripts", "check-install-scripts.ts");
const FIXTURES = join(ROOT, "cli", "test", "fixtures", "suspicious-code", "install-scripts");

function scan(root) {
  const r = spawnSync(process.execPath, [SCRIPT, root], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

const found = (err) =>
  [...err.matchAll(/^(\S+@\S+) ([^\s:]+)(?: ([^\s:]+(?::\d+)?))?: (\S+): /gm)].map((m) => [m[1], m[2], m[3], m[4]].filter(Boolean).join(" "));

/** Copies a fixture folder in as an installed package at `at` (its `manifest.json` becomes `package.json`). */
function install(root, fixture, at) {
  const dest = join(root, at);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(FIXTURES, fixture), dest, { recursive: true });
  renameSync(join(dest, "manifest.json"), join(dest, "package.json"));
  return dest;
}

/** Writes a package folder at `at` with this manifest and these extra files; returns its path. */
function put(root, at, manifest, files = {}) {
  const dest = join(root, at);
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, "package.json"), JSON.stringify(manifest));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dest, file)), { recursive: true });
    writeFileSync(join(dest, file), text);
  }
  return dest;
}

const INERT = { "bin/cli.js": "// Inert: never run.\n" };
const user = { name: "demo-user", version: "1.0.0", scripts: { postinstall: "tool" } };

test("AC-847-5: WHEN a package's own bin comes from directories.bin THEN its script fails with scripts-not-read, as in the review's layout", () => {
  const dir = tmp("onrails-install-forms-");
  install(dir, "fail/bin-directory", "node_modules/user");
  const r = scan(dir);
  assert.equal(r.status, 1, r.out);
  assert.deepEqual(found(r.err), ["user@1.0.0 postinstall tool scripts-not-read"]);
});

test("AC-847-5: WHEN a package's own bin is an array THEN the file it names is read and its hit fails", () => {
  const dir = tmp("onrails-install-forms-");
  install(dir, "fail/bin-array", "node_modules/demo-bin-array");
  const r = scan(dir);
  assert.equal(r.status, 1, r.out);
  assert.ok(found(r.err).includes("demo-bin-array@1.0.0 postinstall bin/tool.js:2 dynamic-exec"), r.err);
  assert.ok(found(r.err).includes("demo-bin-array@1.0.0 postinstall bin/tool.js:2 decode-then-run"), r.err);
});

test("AC-847-5: WHEN another package owns the bin through an array, directories.bin or a name in another case THEN the script that calls it fails", () => {
  const owners = {
    array: { bin: ["./bin/tool"] },
    "array with a folder": { bin: ["lib/sub/tool.js"] },
    "directories.bin": { directories: { bin: "bin" } },
    "upper-case key": { bin: { TOOL: "bin/cli.js" } },
  };
  const want = ["demo-user@1.0.0 postinstall tool scripts-not-read"];
  for (const [form, extra] of Object.entries(owners)) {
    const dir = tmp("onrails-install-forms-");
    put(dir, "node_modules/demo-owner", { name: "demo-owner", version: "1.0.0", ...extra }, INERT);
    put(dir, "node_modules/demo-user", user);
    assert.deepEqual(found(scan(dir).err), want, form);
  }
  const upper = tmp("onrails-install-forms-");
  put(upper, "node_modules/demo-owner", { name: "demo-owner", version: "1.0.0", bin: { tool: "bin/cli.js" } }, INERT);
  put(upper, "node_modules/demo-user", { ...user, scripts: { postinstall: "TOOL" } });
  assert.deepEqual(found(scan(upper).err), ["demo-user@1.0.0 postinstall TOOL scripts-not-read"], "script in upper case");
  const shipped = tmp("onrails-install-forms-");
  put(shipped, "node_modules/demo-user", { ...user, scripts: { postinstall: "TOOL" } }, { "node_modules/.bin/tool": "#!/bin/sh\n# Inert: never run.\n" });
  assert.deepEqual(found(scan(shipped).err), ["demo-user@1.0.0 postinstall TOOL scripts-not-read"], "a shipped .bin entry in another case");
});

test("AC-847-5: WHEN a package's own bin name differs from the script's word only in case THEN the file is read", () => {
  const dir = tmp("onrails-install-forms-");
  const pkg = install(dir, "fail/target-own-bin", "node_modules/demo-own-bin");
  const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ ...manifest, scripts: { postinstall: "DEMO-OWN-BIN --setup" } }));
  assert.ok(found(scan(dir).err).includes("demo-own-bin@1.0.0 postinstall bin/tool.js:2 dynamic-exec"));
});

test("AC-847-5: WHEN a script or bin is named like an Object.prototype member THEN the scan does not crash and still reads the next package", () => {
  const dir = tmp("onrails-install-forms-");
  const names = ["toString", "constructor", "hasOwnProperty", "valueOf", "__proto__"];
  names.forEach((name, i) => put(dir, `node_modules/demo-proto-${i}`, { name: `demo-proto-${i}`, version: "1.0.0", scripts: { postinstall: name } }));
  put(dir, "node_modules/demo-proto-run", { name: "demo-proto-run", version: "1.0.0", scripts: { postinstall: "npm run constructor" } });
  const clean = scan(dir);
  assert.ok(!/TypeError|ERR_INVALID_ARG_TYPE|\n\s+at /.test(clean.err), clean.err);
  assert.deepEqual(found(clean.err), ["demo-proto-run@1.0.0 postinstall>constructor constructor scripts-not-read"]);
  install(dir, "fail/dynamic-exec", "node_modules/zz-demo-dynamic");
  const r = scan(dir);
  assert.ok(!/TypeError|\n\s+at /.test(r.err), r.err);
  assert.ok(found(r.err).includes("demo-dynamic@1.2.3 postinstall dynamic-exec"), r.err);
});

/** One package with a benign script `a` and this postinstall; returns the scan. */
function withPostinstall(postinstall, files = {}) {
  const dir = tmp("onrails-install-forms-");
  put(dir, "node_modules/demo-flags", { name: "demo-flags", version: "1.0.0", scripts: { postinstall, a: "echo ok" } }, files);
  return scan(dir);
}

test("AC-847-5: WHEN a script moves with cd or pushd, or runs commands through xargs or find -exec THEN it fails closed with scripts-not-read", () => {
  const files = { "lib/payload.js": "// Inert: never run.\n" };
  const lines = [
    "cd lib && node payload.js", "cd lib; node payload.js", "pushd lib && node payload.js", "ls | xargs node",
    "find . -name '*.js' -exec node {} \\;", "find lib -execdir node {} +", "find . -ok node {} \\;",
  ];
  for (const line of lines) {
    const r = withPostinstall(line, files);
    assert.equal(r.status, 1, line);
    assert.deepEqual(found(r.err), ["demo-flags@1.0.0 postinstall scripts-not-read"], line);
  }
  assert.equal(withPostinstall("find . -name x", files).status, 0, "find without -exec runs nothing");
});

test("AC-847-5: WHEN --userconfig, --globalconfig or a shipped .npmrc could point npm elsewhere THEN it fails closed, and so does an .npmrc with only other settings", () => {
  for (const line of ["npm run a --userconfig ./x", "npm --globalconfig=./x run a", "pnpm --userconfig ./x a"]) {
    const r = withPostinstall(line);
    assert.equal(r.status, 1, line);
    assert.deepEqual(found(r.err), ["demo-flags@1.0.0 postinstall scripts-not-read"], line);
  }
  for (const npmrc of ["prefix=./sub\n", "workspace = x\n", "; note\nuserconfig=./other\n", "WORKSPACES=true\n"]) {
    const r = withPostinstall("npm run a", { ".npmrc": npmrc });
    assert.equal(r.status, 1, npmrc);
    assert.deepEqual(found(r.err), ["demo-flags@1.0.0 postinstall scripts-not-read"], npmrc);
  }
  // Fix round 2: any shipped .npmrc fails closed, so one with only other settings fails too (stricter than round 1).
  assert.equal(withPostinstall("npm run a", { ".npmrc": "fund=false\naudit=false\n" }).status, 1);
  const linked = tmp("onrails-install-forms-");
  const pkg = put(linked, "node_modules/demo-flags", { name: "demo-flags", version: "1.0.0", scripts: { postinstall: "npm run a", a: "echo ok" } });
  writeFileSync(join(linked, "outside-npmrc"), "fund=false\n");
  symlinkSync(join(linked, "outside-npmrc"), join(pkg, ".npmrc"));
  assert.deepEqual(found(scan(linked).err), ["demo-flags@1.0.0 postinstall scripts-not-read"], "a linked .npmrc is not read");
});
