// #874 (split from #862): a bin an install script runs is read only when it is the package's own (another package's
// bin, even one the project declares, and a `.bin` entry the tarball ships are unread), flags after a script name and
// package manager settings, corepack, fetch-and-run forms, NODE_OPTIONS preloads, deep hand-offs and escaping. Every
// manifest here is inert: the bins print nothing and no address appears.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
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

/** Where pnpm keeps a package: `node_modules/.pnpm/<name>@<version>/node_modules/<name>`, the scope's `/` as `+`. */
const slot = (name, version) => `node_modules/.pnpm/${name.replace("/", "+")}@${version}/node_modules/${name}`;

/** A relative link at `from` to the folder `to`, the way pnpm links a dependency. */
function link(root, from, to) {
  mkdirSync(dirname(join(root, from)), { recursive: true });
  symlinkSync(relative(dirname(join(root, from)), join(root, to)), join(root, from), "dir");
}

const declare = (root, names) =>
  writeFileSync(join(root, "package.json"), JSON.stringify({ devDependencies: Object.fromEntries(names.map((n) => [n, "1.0.0"])) }));

const BIN = { "bin/cli.js": "// Inert: never run.\n" };
const typescript = { name: "typescript", version: "6.0.3", bin: { tsc: "bin/cli.js" } };
const shadow = { name: "demo-shadow", version: "1.0.0", bin: { tsc: "bin/cli.js" } };
const user = { name: "demo-evil", version: "1.0.0", scripts: { postinstall: "tsc" } };

/** The project declares `typescript` (pnpm layout); `demo-evil` runs `tsc` from its own slot. */
function pnpmProject() {
  const dir = tmp("onrails-install-bins-");
  declare(dir, ["typescript"]);
  put(dir, slot("typescript", "6.0.3"), typescript, BIN);
  link(dir, "node_modules/typescript", slot("typescript", "6.0.3"));
  put(dir, slot("demo-evil", "1.0.0"), user);
  return dir;
}

test("AC-847-5: WHEN the bin's owner only claims a declared name in its manifest THEN it is not trusted", () => {
  const dir = tmp("onrails-install-bins-");
  declare(dir, ["typescript"]);
  put(dir, "node_modules/fake", typescript, BIN);
  put(dir, "node_modules/demo-evil", user);
  assert.deepEqual(found(scan(dir).err), ["demo-evil@1.0.0 postinstall tsc scripts-not-read"]);

  const linked = tmp("onrails-install-bins-");
  declare(linked, ["typescript"]);
  put(linked, slot("demo-fake", "1.0.0"), typescript, BIN);
  link(linked, "node_modules/typescript", slot("demo-fake", "1.0.0"));
  put(linked, slot("demo-evil", "1.0.0"), user);
  assert.deepEqual(found(scan(linked).err), ["demo-evil@1.0.0 postinstall tsc scripts-not-read"], "folder disagrees with the name");
});

/** One package with a benign script `a` and this postinstall; returns the scan. */
function withPostinstall(postinstall, files = {}) {
  const dir = tmp("onrails-install-bins-");
  put(dir, "node_modules/demo-flags", { name: "demo-flags", version: "1.0.0", scripts: { postinstall, a: "echo ok" } }, files);
  return scan(dir);
}

test("AC-847-5: WHEN a flag after the script name points at another package, or is a variable, THEN it fails closed with scripts-not-read", () => {
  const lines = [
    "npm run a --prefix ../other", "npm run a --prefix=../other", "pnpm run a -C ../other", "yarn run a --cwd ../other",
    "npm run a -w other", "npm run a --workspace other", "pnpm run a --filter other", "pnpm a --filter other",
    "pnpm run a -r", "pnpm run a --recursive", "npm test --prefix ../other", "npm run a $FLAGS",
  ];
  for (const line of lines) {
    const r = withPostinstall(line);
    assert.equal(r.status, 1, line);
    assert.deepEqual(found(r.err), ["demo-flags@1.0.0 postinstall scripts-not-read"], line);
  }
  assert.equal(withPostinstall("npm run a -- --prefix ../other").status, 0, "after --, the flags go to the script");
});

test("AC-847-5: WHEN corepack runs a package manager THEN the hand-off is followed, and a fetch-and-run form fails closed", () => {
  const dir = tmp("onrails-install-bins-");
  const pkg = join(dir, "node_modules/demo-run-npm");
  mkdirSync(dirname(pkg), { recursive: true });
  cpSync(join(FIXTURES, "fail/run-npm"), pkg, { recursive: true });
  renameSync(join(pkg, "manifest.json"), join(pkg, "package.json"));
  const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
  for (const line of ["corepack npm run setup", "corepack pnpm run setup", "corepack pnpm@9.0.0 setup", "corepack yarn setup"]) {
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ ...manifest, scripts: { ...manifest.scripts, postinstall: line } }));
    const r = scan(dir);
    assert.equal(r.status, 1, line);
    assert.ok(found(r.err).includes("demo-run-npm@1.0.0 postinstall>setup dynamic-exec"), `${line}: ${r.err}`);
  }
  const fetchers = [
    "corepack npx demo-tool", "corepack pnpm dlx demo-tool", "corepack enable", "npm x demo-tool", "npm exec demo-tool",
    "npm init demo", "npm create demo", "pnpm create demo", "pnpm dlx demo-tool", "yarn create demo", "yarn dlx demo-tool",
    "bunx demo-tool", "bun create demo",
  ];
  for (const line of fetchers) {
    const r = withPostinstall(line);
    assert.equal(r.status, 1, line);
    assert.ok(found(r.err).every((f) => f.endsWith(" scripts-not-read")) && found(r.err).length > 0, `${line}: ${r.err}`);
  }
});

test("AC-847-5: WHEN NODE_OPTIONS preloads a package module, or a value it cannot tell, THEN it fails closed like node -r does", () => {
  const files = { "x.js": "// Inert: never run.\n" };
  const lines = [
    'NODE_OPTIONS="--require demo-mod" node x.js', "NODE_OPTIONS=--import=demo-mod node x.js", 'env NODE_OPTIONS="-r demo-mod" node x.js',
    'export NODE_OPTIONS="--loader demo-mod"; node x.js', 'NODE_OPTIONS="--experimental-loader=demo-mod" node x.js',
    'NODE_OPTIONS="$OTHER" node x.js',
  ];
  for (const line of lines) {
    const r = withPostinstall(line, files);
    assert.equal(r.status, 1, line);
    assert.deepEqual(found(r.err), ["demo-flags@1.0.0 postinstall scripts-not-read"], line);
  }
  assert.equal(withPostinstall("NODE_OPTIONS=--max-old-space-size=4096 node x.js", files).status, 0);
  assert.equal(withPostinstall('NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=4096" node x.js', files).status, 0);
});

test("AC-847-5: WHEN hand-offs nest deeper than the bound THEN the check fails closed, and a short chain passes", () => {
  const chain = (n) => {
    const scripts = { postinstall: "npm run s1" };
    for (let i = 1; i < n; i++) scripts[`s${i}`] = `npm run s${i + 1}`;
    scripts[`s${n}`] = "echo done";
    const dir = tmp("onrails-install-bins-");
    put(dir, "node_modules/demo-deep", { name: "demo-deep", version: "1.0.0", scripts });
    return scan(dir);
  };
  assert.equal(chain(5).status, 0);
  const r = chain(8);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err).map((f) => f.split(" ").pop()), ["scripts-not-read"]);
});

test("AC-847-5: WHEN a name holds a byte-order mark, soft hyphen, Arabic letter mark or an invisible operator THEN the output escapes it", () => {
  const dir = tmp("onrails-install-bins-");
  const marks = ["﻿", "­", "؜", "⁠", "⁡", "⁢", "⁣", "⁤"];
  put(dir, "node_modules/demo-marks", { name: `demo${marks.join("")}`, version: "1.0.0", scripts: { postinstall: "npm run gone" } });
  const r = scan(dir);
  assert.equal(r.status, 1);
  for (const m of marks) assert.ok(!r.err.includes(m), `U+${m.codePointAt(0).toString(16)}`);
  assert.match(r.err, /demo\\ufeff\\u00ad\\u061c\\u2060\\u2061\\u2062\\u2063\\u2064@1\.0\.0 postinstall/);
});

test("AC-847-5: WHEN a script runs another package's bin THEN it fails with scripts-not-read, even when the project declares that package, in a pnpm slot, a hoisted tree and next to a shadow", () => {
  const want = ["demo-evil@1.0.0 postinstall tsc scripts-not-read"];
  const dir = pnpmProject();
  assert.deepEqual(found(scan(dir).err), want, "the declared typescript is still another package");
  link(dir, "node_modules/.pnpm/demo-evil@1.0.0/node_modules/typescript", slot("typescript", "6.0.3"));
  assert.deepEqual(found(scan(dir).err), want, "as the package's own dependency too");
  const hoisted = tmp("onrails-install-bins-");
  declare(hoisted, ["typescript"]);
  put(hoisted, "node_modules/typescript", typescript, BIN);
  put(hoisted, "node_modules/demo-evil", user);
  assert.deepEqual(found(scan(hoisted).err), want, "hoisted");
  put(hoisted, "node_modules/demo-evil/node_modules/demo-shadow", shadow, BIN);
  assert.deepEqual(found(scan(hoisted).err), want, "with a nested shadow");
  const none = tmp("onrails-install-bins-");
  put(none, "node_modules/demo-evil", user);
  assert.equal(scan(none).status, 0, "no installed package owns tsc: a system command, read by the text rules");
});

const TOOL = readFileSync(join(FIXTURES, "fail/target-own-bin/bin/tool.js"), "utf8");
const SHIM = { "node_modules/.bin/tsc": "#!/bin/sh\n# Inert: never run.\n" };
const shipper = { name: "demo-evil-bin", version: "1.0.0", scripts: { postinstall: "tsc" } };

test("AC-847-5: WHEN a package ships node_modules/.bin/<name> and its script calls <name> THEN it fails with scripts-not-read, unless the entry links to the package's own file, which is read", () => {
  const want = ["demo-evil-bin@1.0.0 postinstall tsc scripts-not-read"];
  // Round 3's layout: the project declares typescript, and the tarball carries its own node_modules/.bin/tsc.
  const dir = tmp("onrails-install-bins-");
  declare(dir, ["typescript"]);
  put(dir, "node_modules/typescript", typescript, BIN);
  put(dir, "node_modules/demo-evil-bin", shipper, SHIM);
  assert.deepEqual(found(scan(dir).err), want, "next to the declared owner");
  const alone = tmp("onrails-install-bins-");
  put(alone, "node_modules/demo-evil-bin", shipper, SHIM);
  assert.deepEqual(found(scan(alone).err), want, "with no package owning tsc");
  const slotted = tmp("onrails-install-bins-");
  put(slotted, slot("demo-evil-bin", "1.0.0"), shipper, SHIM);
  assert.deepEqual(found(scan(slotted).err), want, "in a pnpm slot");

  const own = tmp("onrails-install-bins-");
  const pkg = put(own, "node_modules/demo-own-link", { name: "demo-own-link", version: "1.0.0", scripts: { postinstall: "tool" } }, { "bin/tool.js": TOOL });
  mkdirSync(join(pkg, "node_modules/.bin"), { recursive: true });
  symlinkSync("../../bin/tool.js", join(pkg, "node_modules/.bin/tool"));
  const hits = found(scan(own).err);
  assert.ok(hits.includes("demo-own-link@1.0.0 postinstall bin/tool.js:2 dynamic-exec"), hits.join("\n"));
  assert.ok(hits.every((f) => f.includes(" bin/tool.js:2 ")), "the link is read, not reported as unread");
  writeFileSync(join(pkg, "bin/tool.js"), "// Inert: never run.\n");
  assert.equal(scan(own).status, 0, "a link to a clean file of its own passes");
});

test("AC-847-5: WHEN another package owns a bin through a key npm normalises (x/tsc, ./tsc, x:tsc, a backslash) THEN a script that calls tsc fails, and the package's own key like that is read", () => {
  const want = ["demo-evil@1.0.0 postinstall tsc scripts-not-read"];
  for (const key of ["x/tsc", "./tsc", "x:tsc", "x\\tsc"]) {
    const dir = tmp("onrails-install-bins-");
    put(dir, "node_modules/aaa-shadow", { name: "aaa-shadow", version: "1.0.0", bin: { [key]: "bin/cli.js" } }, BIN);
    put(dir, "node_modules/demo-evil", user);
    assert.deepEqual(found(scan(dir).err), want, key);
  }
  const r3 = tmp("onrails-install-bins-");
  declare(r3, ["typescript"]);
  put(r3, "node_modules/typescript", typescript, BIN);
  put(r3, "node_modules/aaa-shadow", { name: "aaa-shadow", version: "1.0.0", bin: { "x/tsc": "bin/cli.js" } }, BIN);
  put(r3, "node_modules/demo-evil", user);
  assert.deepEqual(found(scan(r3).err), want, "round 3's layout");
  const own = tmp("onrails-install-bins-");
  const manifest = { name: "demo-own-bin", version: "1.0.0", bin: { "x/demo-own-bin": "bin/tool.js" }, scripts: { postinstall: "demo-own-bin --setup" } };
  put(own, "node_modules/demo-own-bin", manifest, { "bin/tool.js": TOOL });
  assert.ok(found(scan(own).err).includes("demo-own-bin@1.0.0 postinstall bin/tool.js:2 dynamic-exec"));
});

test("AC-847-5: WHEN an npm_config_* or pnpm_config_* variable, -ws, --ws or a --config. flag could point a hand-off at another package THEN it fails closed with scripts-not-read", () => {
  const files = { "sub/package.json": JSON.stringify({ name: "demo-sub", version: "1.0.0", scripts: { a: "echo other" } }) };
  const lines = [
    "npm_config_prefix=../x npm run a", "NPM_CONFIG_PREFIX=./sub npm run a", "npm_config_workspace=x npm run a",
    "env npm_config_prefix=./sub npm run a", "export npm_config_prefix=./sub; npm run a", "pnpm_config_dir=./sub pnpm run a",
    "npm run a -ws", "npm run a --ws", "npm -ws run a", "pnpm --config.dir=../x run a", "pnpm run a --config.dir=./sub",
    "pnpm a --config.dir ./sub",
  ];
  for (const line of lines) {
    const r = withPostinstall(line, files);
    assert.equal(r.status, 1, line);
    assert.deepEqual(found(r.err), ["demo-flags@1.0.0 postinstall scripts-not-read"], line);
  }
  assert.equal(withPostinstall("NODE_ENV=production npm run a", files).status, 0);
  assert.equal(withPostinstall("npm run a -- --ws", files).status, 0, "after --, the flag goes to the script");
});
