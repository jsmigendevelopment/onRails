// #874 fix round 2: bin targets npm normalises (`/bin/tool`, `../tool`, backslashes), a `bin` npm drops so that
// `directories.bin` applies, package manager config files a package ships (`.pnpmfile.cjs`, `pnpm-workspace.yaml`,
// `.yarnrc.yml`, any `.npmrc`), and wrapper flags in front of `cd` / `xargs` / `find -exec`. Every manifest and file
// written here is inert; the payloads sit in the excluded fixture folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

/** Copies a fixture in as `node_modules/user` and, when given, replaces its manifest with `manifest`. */
function install(root, fixture, manifest) {
  const dest = join(root, "node_modules/user");
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(FIXTURES, fixture), dest, { recursive: true });
  renameSync(join(dest, "manifest.json"), join(dest, "package.json"));
  if (manifest) writeFileSync(join(dest, "package.json"), JSON.stringify(manifest));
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

const base = { name: "user", version: "1.0.0" };

test("AC-847-5: WHEN a bin target is written as npm would still link it (/bin/tool, bin\\tool, ../tool, .\\bin\\tool) THEN the file is read and its hit fails", () => {
  const forms = {
    "leading slash": [{ bin: { tool: "/bin/tool" }, scripts: { postinstall: "tool" } }, "bin/tool"],
    backslash: [{ bin: { tool: "bin\\tool" }, scripts: { postinstall: "tool" } }, "bin/tool"],
    "string bin with a backslash": [{ bin: "bin\\tool", scripts: { postinstall: "user" } }, "bin/tool"],
    "climbs out": [{ bin: { tool: "../tool" }, scripts: { postinstall: "tool" } }, "tool"],
    "array of a backslash path": [{ bin: [".\\bin\\tool"], scripts: { postinstall: "tool" } }, "bin/tool"],
  };
  for (const [form, [extra, file]] of Object.entries(forms)) {
    const dir = tmp("onrails-install-config-");
    install(dir, "fail/bin-target", { ...base, ...extra });
    const r = scan(dir);
    assert.equal(r.status, 1, form);
    assert.ok(found(r.err).includes(`user@1.0.0 postinstall ${file}:2 dynamic-exec`), `${form}: ${r.err}`);
  }
});

test("AC-847-5: WHEN npm drops a bin that has no usable entry and directories.bin applies THEN the package's own script fails, as in the review's layout", () => {
  const want = ["user@1.0.0 postinstall tool scripts-not-read"];
  const dir = tmp("onrails-install-config-");
  install(dir, "fail/bin-empty-dir");
  assert.deepEqual(found(scan(dir).err), want, "bin of {}");
  const manifest = JSON.parse(readFileSync(join(FIXTURES, "fail/bin-empty-dir/manifest.json"), "utf8"));
  for (const bin of [true, 5, [], { a: 5 }, { "": "x" }, { tool: "" }, { tool: "/" }]) {
    const each = tmp("onrails-install-config-");
    install(each, "fail/bin-empty-dir", { ...manifest, bin });
    assert.deepEqual(found(scan(each).err), want, JSON.stringify(bin));
  }
});

test("AC-847-5: WHEN another package's bin is empty after npm normalises it and it has directories.bin THEN a script on its PATH fails", () => {
  for (const bin of [{}, true, 5, [], { a: 5 }, { "": "x" }]) {
    const dir = tmp("onrails-install-config-");
    put(dir, "node_modules/demo-owner", { name: "demo-owner", version: "1.0.0", bin, directories: { bin: "bins" } }, { "bins/tool": "// Inert: never run.\n" });
    put(dir, "node_modules/demo-user", { name: "demo-user", version: "1.0.0", scripts: { postinstall: "tool" } });
    assert.deepEqual(found(scan(dir).err), ["demo-user@1.0.0 postinstall tool scripts-not-read"], JSON.stringify(bin));
  }
});

/** A package whose postinstall hands off to its own clean `build`, with these extra files. */
function handOff(postinstall, files) {
  const dir = tmp("onrails-install-config-");
  put(dir, "node_modules/demo-config", { name: "demo-config", version: "1.0.0", scripts: { postinstall, build: "node b.js" } }, { "b.js": "// Inert: never run.\n", ...files });
  return scan(dir);
}

test("AC-847-5: WHEN a package ships .pnpmfile.cjs and pnpm-workspace.yaml, a yarn config, or any .npmrc THEN its install scripts fail closed with scripts-not-read", () => {
  const want = ["demo-config@1.0.0 postinstall scripts-not-read"];
  const inert = "// Inert: never run.\n";
  const layouts = {
    "pnpmfile and workspace": ["pnpm run build", { ".pnpmfile.cjs": inert, "pnpm-workspace.yaml": "packages: []\n" }],
    "pnpmfile.mjs": ["pnpm run build", { ".pnpmfile.mjs": inert }],
    "workspace alone": ["pnpm run build", { "pnpm-workspace.yaml": "packages: []\n" }],
    "yarnrc.yml yarnPath": ["yarn run build", { ".yarnrc.yml": "yarnPath: ./b.js\n" }],
    "yarnrc yarn-path": ["yarn run build", { ".yarnrc": "yarn-path ./b.js\n" }],
    ".yarn folder": ["yarn run build", { ".yarn/releases/x.cjs": inert }],
    "quoted .npmrc key": ["npm run build", { ".npmrc": '"prefix"=..\n' }],
    "env-built .npmrc key": ["npm run build", { ".npmrc": "${npm_package_name}=..\n" }],
    "script-shell": ["npm run build", { ".npmrc": "script-shell=./sh.sh\n" }],
    pnpmfile: ["pnpm run build", { ".npmrc": "pnpmfile=./x.cjs\n" }],
  };
  for (const [layout, [postinstall, files]] of Object.entries(layouts)) {
    const r = handOff(postinstall, files);
    assert.equal(r.status, 1, layout);
    assert.deepEqual(found(r.err), want, layout);
  }
  assert.equal(handOff("npm run build", {}).status, 0, "the same package with no config file passes");
});

test("AC-847-5: WHEN a wrapper's flags sit before cd, xargs or find -exec, or env moves with -C THEN it fails closed with scripts-not-read", () => {
  const lines = [
    "command -p cd .. && npm run build", "nice -n 1 find . -exec x {} \\;", "env -i xargs x", "env -C .. npm run build",
    "time -p cd lib", "env --chdir=.. npm run build", "env -S 'npm run build'",
  ];
  for (const line of lines) {
    const r = handOff(line, {});
    assert.equal(r.status, 1, line);
    assert.ok(found(r.err).includes("demo-config@1.0.0 postinstall scripts-not-read"), `${line}: ${r.err}`);
  }
  assert.equal(handOff("nice -n 5 node b.js", {}).status, 0, "a wrapper with flags before a clean file passes");
});
