// #880 (follow-up to #876): `env` short-flag clusters and attached forms that move or build the command, more wrappers
// (`stdbuf`, `timeout`, `doas`, `ionice`, `setsid`) whose flags and values are skipped so the head word behind them is
// checked, and package manager config files in a folder above the package. Every manifest and file written here is
// inert; the payloads sit in the excluded fixture folder.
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

/** Copies a fixture in as an installed package at `at`, with its postinstall replaced by `postinstall` when given. */
function install(root, fixture, at, postinstall) {
  const dest = join(root, at);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(FIXTURES, fixture), dest, { recursive: true });
  renameSync(join(dest, "manifest.json"), join(dest, "package.json"));
  if (postinstall !== undefined) {
    const manifest = JSON.parse(readFileSync(join(dest, "package.json"), "utf8"));
    manifest.scripts.postinstall = postinstall;
    writeFileSync(join(dest, "package.json"), JSON.stringify(manifest));
  }
  return dest;
}

/** Scans one fresh project holding `fixture` with this postinstall line. */
function withLine(fixture, line, at = "node_modules/user") {
  const dir = tmp("onrails-install-wrappers-");
  install(dir, fixture, at, line);
  return scan(dir);
}

const HANDOFF = "fail/wrapper-handoff";
const CLEAN = "ok/wrapper-handoff";
const FOLLOWED = ["demo-wrapper@1.0.0 postinstall>build dynamic-exec"];
const NOT_READ = ["demo-wrapper@1.0.0 postinstall scripts-not-read"];

test("AC-880-1: WHEN env has a short-flag cluster or an attached value that moves the folder or builds the command (-iC sub, -vC, -C./sub, -S\"...\", -iS) THEN the script fails with scripts-not-read", () => {
  const lines = [
    "env -iC sub npm run build",
    "env -vC sub npm run build",
    "env -C./sub npm run build",
    "env -C sub npm run build",
    'env -S"npm run build"',
    "env -S'npm run build'",
    "env -iS 'npm run build'",
    'env -iS"npm run build"',
    "env -i -vC sub npm run build",
    "env -iuFOO -C sub npm run build",
    "env --chdir sub npm run build",
    "env --split-string='npm run build'",
    "env FOO=1 env -vC sub npm run build",
    "sudo -iC 3 npm run build",
  ];
  for (const line of lines) {
    const r = withLine(HANDOFF, line);
    assert.equal(r.status, 1, line);
    assert.deepEqual(found(r.err), NOT_READ, `${line}: ${r.err}`);
  }
});

test("AC-880-1: WHEN env's flags do not move or build anything (-i, -v, -u NAME, -uC, -iu NAME) THEN the command behind them is still read", () => {
  // `-uC` unsets a variable named C, and `-iu NAME` takes NAME as the value of -u: neither moves the folder.
  for (const flags of ["-i", "-v", "-iv", "-u C", "-uC", "-u S", "-iu FOO", "-iuS", "-i -u FOO"]) {
    assert.deepEqual(found(withLine(HANDOFF, `env ${flags} npm run build`).err), FOLLOWED, flags);
    const clean = withLine(CLEAN, `env ${flags} npm run build`);
    assert.equal(clean.status, 0, `${flags}: ${clean.err}`);
  }
  // The head word behind a value flag in a cluster is still checked (`-iu FOO` must not take `cd` as the value).
  assert.deepEqual(found(withLine(HANDOFF, "env -iu FOO cd ..").err), NOT_READ);
});

test("AC-880-2: WHEN stdbuf, timeout, doas, ionice or setsid wraps a command THEN their flags and values are skipped and the head word behind them is checked", () => {
  const wrapped = [
    "stdbuf -oL npm run build",
    "stdbuf -o L -e0 npm run build",
    "stdbuf --output=L --input 0 npm run build",
    "timeout 5 npm run build",
    "timeout -s KILL 5 npm run build",
    "timeout --foreground --kill-after=2 5 npm run build",
    "timeout -k 2s -s TERM 5s npm run build",
    "timeout -- 5 npm run build",
    "doas npm run build",
    "doas -n -u root npm run build",
    "ionice -c3 npm run build",
    "ionice -c 2 -n 7 npm run build",
    "ionice --class idle npm run build",
    "setsid npm run build",
    "setsid -f -w npm run build",
    "nice -n 5 timeout 5 stdbuf -oL setsid ionice -c3 doas npm run build",
  ];
  for (const line of wrapped) {
    assert.deepEqual(found(withLine(HANDOFF, line).err), FOLLOWED, line);
    const clean = withLine(CLEAN, line);
    assert.equal(clean.status, 0, `${line}: ${clean.err}`);
  }
});

test("AC-880-2: WHEN a new wrapper sits in front of cd, xargs, find -exec or an env that moves THEN it fails with scripts-not-read", () => {
  const lines = [
    "timeout 5 cd ..",
    "timeout -s KILL 5 xargs x",
    "stdbuf -oL find . -exec x {} \\;",
    "doas -u root cd ..",
    "ionice -c3 cd ..",
    "setsid -f cd ..",
    "setsid env -C .. npm run build",
    "timeout 5 env -iC .. npm run build",
    "stdbuf -oL doas -u root ionice -c2 timeout 9 cd ..",
    "doas -C ./conf npm run build",
  ];
  for (const line of lines) {
    const r = withLine(HANDOFF, line);
    assert.equal(r.status, 1, line);
    assert.ok(found(r.err).includes(NOT_READ[0]), `${line}: ${r.err}`);
  }
});

/** Writes a package folder at `at` with this manifest (none when `manifest` is null) and these extra files. */
function put(root, at, manifest, files = {}) {
  const dest = join(root, at);
  mkdirSync(dest, { recursive: true });
  if (manifest) writeFileSync(join(dest, "package.json"), JSON.stringify(manifest));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dest, file)), { recursive: true });
    writeFileSync(join(dest, file), text);
  }
  return dest;
}

test("AC-880-3: WHEN a folder above a package (up to the modules root) holds a pnpm-workspace.yaml, .npmrc, .pnpmfile or yarn config THEN the package's install scripts fail with scripts-not-read", () => {
  const inert = "# Inert: never run.\n";
  const configs = ["pnpm-workspace.yaml", ".npmrc", ".pnpmfile.cjs", ".pnpmfile.mjs", ".yarnrc", ".yarnrc.yml", ".yarn/releases/x.cjs"];
  const layouts = {
    "nested under the package that ships it": (dir, file) => {
      put(dir, "node_modules/demo-holder", { name: "demo-holder", version: "1.0.0" }, { [file]: inert });
      return install(dir, CLEAN, "node_modules/demo-holder/node_modules/demo-wrapper-ok");
    },
    "in a pnpm slot": (dir, file) => {
      put(dir, "node_modules/.pnpm/demo-wrapper-ok@1.0.0", null, { [file]: inert });
      return install(dir, CLEAN, "node_modules/.pnpm/demo-wrapper-ok@1.0.0/node_modules/demo-wrapper-ok");
    },
    "in the scope folder": (dir, file) => {
      put(dir, "node_modules/@demo", null, { [file]: inert });
      return install(dir, CLEAN, "node_modules/@demo/wrapper-ok");
    },
    "three levels up": (dir, file) => {
      put(dir, "node_modules/demo-holder", { name: "demo-holder", version: "1.0.0" }, { [file]: inert });
      return install(dir, CLEAN, "node_modules/demo-holder/node_modules/@demo/wrapper-ok");
    },
    "the modules root itself": (dir, file) => {
      put(dir, "node_modules", null, { [file]: inert });
      return install(dir, CLEAN, "node_modules/demo-wrapper-ok");
    },
  };
  for (const [layout, build] of Object.entries(layouts)) {
    for (const file of configs) {
      const dir = tmp("onrails-install-wrappers-");
      build(dir, file);
      const r = scan(dir);
      assert.equal(r.status, 1, `${layout}: ${file}`);
      assert.deepEqual(found(r.err), ["demo-wrapper-ok@1.0.0 postinstall scripts-not-read"], `${layout}: ${file}: ${r.err}`);
    }
  }
});

test("AC-880-3: WHEN the config file sits above the modules root (the project's own) or no folder above holds one THEN the package is read as before and passes", () => {
  const dir = tmp("onrails-install-wrappers-");
  // The project's own files: pnpm finds them on the way up too, and they are the person's, not a package's.
  writeFileSync(join(dir, "pnpm-workspace.yaml"), "packages: []\n");
  writeFileSync(join(dir, ".npmrc"), "strict-peer-dependencies=false\n");
  install(dir, CLEAN, "node_modules/demo-wrapper-ok");
  install(dir, CLEAN, "node_modules/.pnpm/demo-wrapper-ok@1.0.0/node_modules/demo-wrapper-ok");
  const r = scan(dir);
  assert.equal(r.status, 0, r.err);
});

test("AC-880-3: WHEN a sibling package or the package's own sub folder holds the config file THEN only the package it belongs to is affected", () => {
  const dir = tmp("onrails-install-wrappers-");
  put(dir, "node_modules/demo-sibling", { name: "demo-sibling", version: "1.0.0" }, { ".npmrc": "# Inert: never run.\n" });
  install(dir, CLEAN, "node_modules/demo-wrapper-ok");
  assert.equal(scan(dir).status, 0, "a sibling's config file is not above the package");
});

test("AC-880-4: WHEN decision 874-1 lists what the scan cannot see THEN it says scripts that call python, make or sh are read as text and not followed", () => {
  const text = readFileSync(join(ROOT, "docs", "decisions", "874-1.md"), "utf8");
  const limits = text.slice(text.indexOf("**Known limits"));
  assert.match(limits, /python/);
  assert.match(limits, /\bmake\b/);
  assert.match(limits, /\bsh\b/);
  assert.match(limits, /read as text[^.]*not followed/i);
});
