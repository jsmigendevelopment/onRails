// #862 fix round 2: which bin an install script really runs (the package manager's PATH, not any owner of the name),
// flags after a script name, corepack, fetch-and-run forms, NODE_OPTIONS preloads, deep hand-offs and escaping. Every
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

test("AC-847-5: WHEN a package's own dependency shadows a bin the project declares THEN the script that runs it fails, in a pnpm slot, a hoisted npm tree and a nested one", () => {
  const dir = pnpmProject();
  assert.equal(scan(dir).status, 0, "with no shadow, tsc is the project's own typescript");
  put(dir, slot("demo-shadow", "1.0.0"), shadow, BIN);
  link(dir, "node_modules/.pnpm/demo-evil@1.0.0/node_modules/demo-shadow", slot("demo-shadow", "1.0.0"));
  const r = scan(dir);
  assert.equal(r.status, 1, r.out);
  assert.deepEqual(found(r.err), ["demo-evil@1.0.0 postinstall tsc scripts-not-read"]);
  put(dir, slot("demo-evil", "1.0.0"), { ...user, bin: { tsc: "bin/cli.js" } }, BIN);
  assert.deepEqual(found(scan(dir).err), ["demo-evil@1.0.0 postinstall tsc scripts-not-read"], "an own bin of that name hides nothing");

  const hoisted = tmp("onrails-install-bins-");
  declare(hoisted, ["typescript"]);
  put(hoisted, "node_modules/typescript", typescript, BIN);
  put(hoisted, "node_modules/demo-evil", user);
  assert.equal(scan(hoisted).status, 0);
  put(hoisted, "node_modules/demo-shadow", shadow, BIN);
  assert.deepEqual(found(scan(hoisted).err), ["demo-evil@1.0.0 postinstall tsc scripts-not-read"], "two owners side by side");
  const nested = tmp("onrails-install-bins-");
  declare(nested, ["typescript"]);
  put(nested, "node_modules/typescript", typescript, BIN);
  put(nested, "node_modules/demo-evil", user);
  put(nested, "node_modules/demo-evil/node_modules/demo-shadow", shadow, BIN);
  assert.deepEqual(found(scan(nested).err), ["demo-evil@1.0.0 postinstall tsc scripts-not-read"], "nearest owner wins");
});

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

test("AC-847-5: WHEN the winning owner really is the declared package THEN tsc from a slot and @axe-core/playwright's `pnpm exec playwright` pass, as in a fresh app", () => {
  const dir = pnpmProject();
  link(dir, "node_modules/.pnpm/demo-evil@1.0.0/node_modules/typescript", slot("typescript", "6.0.3"));
  assert.equal(scan(dir).status, 0, "typescript as the package's own dependency is the same folder");

  // The real layout: playwright-core sits in the slot but owns only `playwright-core`; the hoisted `playwright` package
  // comes after the project's own node_modules, so `playwright` is @playwright/test, which the project declares.
  const axe = tmp("onrails-install-bins-");
  declare(axe, ["@playwright/test"]);
  const axeAt = "node_modules/.pnpm/@axe-core+playwright@4.14.0_playwright-core@1.65.1/node_modules/@axe-core/playwright";
  put(axe, axeAt, { name: "@axe-core/playwright", version: "4.14.0", scripts: { prepare: "pnpm exec playwright install" } });
  put(axe, slot("playwright-core", "1.65.1"), { name: "playwright-core", version: "1.65.1", bin: { "playwright-core": "bin/cli.js" } }, BIN);
  link(axe, "node_modules/.pnpm/@axe-core+playwright@4.14.0_playwright-core@1.65.1/node_modules/playwright-core", slot("playwright-core", "1.65.1"));
  put(axe, slot("@playwright/test", "1.65.1"), { name: "@playwright/test", version: "1.65.1", bin: { playwright: "bin/cli.js" } }, BIN);
  link(axe, "node_modules/@playwright/test", slot("@playwright/test", "1.65.1"));
  put(axe, "node_modules/.pnpm/node_modules/playwright", { name: "playwright", version: "1.65.1", bin: { playwright: "bin/cli.js" } }, BIN);
  const r = scan(axe);
  assert.equal(r.status, 0, r.err);
  declare(axe, []);
  assert.deepEqual(found(scan(axe).err), ["@axe-core/playwright@4.14.0 prepare playwright scripts-not-read"], "undeclared, it is unread");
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
