// Preflight's first screen (#983): npm is found where Node puts it, a package-manager row never puts the "Installs are
// blocked" stop over a project with nothing to install, and a missing npm is named as npm, with why this project needs it.
// The npm here is a fake: a POSIX shell script or, on a fake win32, an npm.cmd with a fake spawn. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { main, probe } from "../src/preflight.mjs";
import { render } from "../src/preflight-output.mjs";
import { checkRegistry } from "../src/preflight-registry.mjs";
import { realSys } from "../src/preflight-sys.mjs";
import { logger, put } from "./helpers.mjs";
import { fakeSys, HEALTHY, project, temp } from "./preflight-fakes.mjs";

const posixOnly = { skip: process.platform === "win32" ? "the fake npm is a POSIX shell script" : false };
const READ = { read: true };
const row = (report, id) => report.results.find((r) => r.id === id);
const STOP = /^Installs are blocked: don't scaffold or build/m;
const FAIL = { ok: false, out: "npm error code ENOTFOUND" };

/** A fake npm-cli.js that answers the registry check and logs the file that ran, in the layout Node 24 ships on POSIX. */
function nodeDir() {
  const root = temp("onrails-node24-");
  const cli = join(root, "lib", "node_modules", "npm", "bin", "npm-cli.js");
  put(root, "lib/node_modules/npm/bin/npm-cli.js", `#!/bin/sh\necho "$0" >> "${join(root, "ran")}"\n`
    + `case "$1" in config) echo https://registry.npmjs.org/;; *) echo 11.6.2;; esac\n`);
  chmodSync(cli, 0o755);
  mkdirSync(join(root, "bin"));
  put(root, "bin/node", "");
  return { root, bin: join(root, "bin"), cli, ran: () => (existsSync(join(root, "ran")) ? readFileSync(join(root, "ran"), "utf8").trim().split("\n") : []) };
}

/** A win32 session whose spawn is faked: it records each start and answers the registry check. */
function winSys(env, execPath) {
  const seen = [];
  const start = (file, args) => {
    seen.push([file, ...args].join(" "));
    const child = Object.assign(new EventEmitter(), { pid: 1, stdout: new PassThrough(), stderr: new PassThrough() });
    setImmediate(() => { child.stdout.end(args.join(" ").includes("config get") ? "https://registry.npmjs.org/" : "11.6.2"); child.emit("exit", 0); child.emit("close", 0); });
    return child;
  };
  const env32 = { PATHEXT: ".COM;.EXE;.BAT;.CMD", ComSpec: "C:\\Windows\\System32\\cmd.exe", ...env };
  return { sys: { ...realSys({ platform: "win32", env: env32, start }), execPath }, seen };
}

test("AC-983-1: WHEN npm is on PATH next to Node 24 as a symlink to npm-cli.js or as a shell shim THEN preflight reports it present", posixOnly, async () => {
  const link = nodeDir();
  symlinkSync("../lib/node_modules/npm/bin/npm-cli.js", join(link.bin, "npm"));
  const shim = nodeDir();
  put(shim.bin, "npm", `#!/bin/sh\nexec "${shim.cli}" "$@"\n`);
  chmodSync(join(shim.bin, "npm"), 0o755);
  for (const [name, layout] of [["symlink", link], ["shim", shim]]) {
    const sys = { ...realSys({ env: { PATH: layout.bin } }), execPath: join(layout.bin, "node") };
    const r = await checkRegistry(project(), "claude", sys, "npm", READ);
    assert.equal(r.status, "ok", `${name}: ${r.detail}`);
    assert.equal(r.detail, "registry.npmjs.org answered", name);
    assert.ok(layout.ran().length > 0, `${name}: the npm next to Node ran`);
  }
});

test("AC-983-1: WHEN npm is an npm.cmd on PATH next to Node 24 on Windows THEN preflight reports it present, through cmd.exe", async () => {
  const bin = temp("onrails-node24-win-");
  for (const name of ["node.exe", "npm", "npm.cmd", "npm.ps1"]) put(bin, name, "");
  const { sys, seen } = winSys({ PATH: bin }, join(bin, "node.exe"));
  const r = await checkRegistry(project(), "claude", sys, "npm", READ);
  assert.equal(r.status, "ok", r.detail);
  assert.ok(seen[0].startsWith("C:\\Windows\\System32\\cmd.exe /d /v:off /s /c "), seen[0]);
  assert.ok(seen[0].includes(join(bin, "npm.cmd")), seen[0]);
});

test("AC-983-1: WHEN npm sits next to the Node that runs preflight but that folder isn't on PATH THEN preflight names the folder, not a missing npm", posixOnly, async () => {
  const layout = nodeDir();
  symlinkSync("../lib/node_modules/npm/bin/npm-cli.js", join(layout.bin, "npm"));
  const sys = { ...realSys({ env: { PATH: temp("onrails-empty-bin-") } }), execPath: join(layout.bin, "node") };
  const r = await checkRegistry(project(), "claude", sys, "npm", READ);
  assert.equal(r.status, "fix", r.detail);
  assert.equal(r.detail, `npm is next to this Node, in ${layout.bin}, but that folder isn't on PATH`);
  assert.match(r.ladder[0].text, new RegExp(`export PATH="${layout.bin}:\\$PATH"`));
  assert.doesNotMatch(JSON.stringify(r), /isn't installed|Install a Node/);
  assert.deepEqual(layout.ran(), [], "nothing ran: the folder is named, not used");
});

test("AC-983-1: WHEN an npm.cmd sits next to node.exe but that folder isn't on PATH THEN preflight names the folder, in PowerShell's words", async () => {
  const bin = temp("onrails-node24-win-");
  for (const name of ["node.exe", "npm.cmd"]) put(bin, name, "");
  const { sys, seen } = winSys({ PATH: temp("onrails-empty-bin-") }, join(bin, "node.exe"));
  const r = await checkRegistry(project(), "claude", sys, "npm", READ);
  assert.equal(r.status, "fix", r.detail);
  assert.match(r.detail, /^npm is next to this Node, in .*, but that folder isn't on PATH$/);
  assert.match(r.ladder[0].text, /\$env:Path = /);
  assert.deepEqual(seen, [], "nothing started");
});

test("AC-983-1: WHEN npm is on PATH in a folder left off before the read THEN preflight says so, runs nothing from it, and never says it isn't installed", posixOnly, async () => {
  const layout = nodeDir();
  symlinkSync("../lib/node_modules/npm/bin/npm-cli.js", join(layout.bin, "npm"));
  chmodSync(layout.bin, 0o777);
  const dir = project({ "package.json": JSON.stringify({ dependencies: { a: "1.0.0" } }) });
  const sys = { ...realSys({ env: { PATH: layout.bin } }), execPath: join(layout.bin, "node") };
  const report = await probe(dir, sys);
  const registry = row(report, "registry");
  assert.equal(registry.status, "limited", registry.detail);
  assert.match(registry.detail, /^npm is on PATH, in a folder left off before the read/);
  assert.ok(report.unsafe.some((why) => why.includes(layout.bin)), "the folder is named under the table");
  assert.deepEqual(layout.ran(), [], "npm ran from a folder another user can write");
});

// A project that declares no dependencies and has no lockfile needs no install.
const NOTHING = { "empty package.json": "{}", "scripts only": JSON.stringify({ name: "notes", type: "module", scripts: { test: "node --test" } }) };

test("AC-983-2: WHEN a project declares no dependencies and needs no install THEN no package-manager row produces the stop headline", async () => {
  const causes = { "the registry didn't answer": { answers: { ...HEALTHY, "npm view": FAIL } }, "npm isn't on PATH": { answers: HEALTHY, missing: ["npm"] } };
  for (const [kind, pkg] of Object.entries(NOTHING)) {
    for (const [cause, given] of Object.entries(causes)) {
      const log = logger();
      const code = await main([project({ "package.json": pkg })], { sys: fakeSys(given), log });
      const text = log.text();
      assert.doesNotMatch(text, STOP, `${kind}, ${cause}`);
      assert.match(text, /^Nothing here needs an install yet/m, `${kind}, ${cause}`);
      // The row itself is unchanged: still a failure with its ladder, so the exit code and the record still show it.
      assert.match(text, /^\| Package registry \| ✗ \|/m, `${kind}, ${cause}`);
      assert.equal(code, 1, `${kind}, ${cause}`);
    }
  }
});

// The rows that can stop a build, each made to fail on a fake session.
const GO = "module example.com/app\n\ngo 1.26\n";
const GO_OK = { "go version": { ok: true, out: "go version go1.26.11 linux/amd64" }, "go list": { ok: true, out: "golang.org/x/sync v0.1.0" } };
const CAUSES = {
  "registry: no answer": { answers: { ...HEALTHY, "npm view": FAIL } },
  "registry: npm missing": { answers: HEALTHY, missing: ["npm"] },
  "versions: Node too old": { answers: HEALTHY, node: "20.1.0" },
  "go: missing": { answers: HEALTHY, missing: ["go"], go: true },
  "go: too old": { answers: { ...HEALTHY, ...GO_OK, "go version": { ok: true, out: "go version go1.21.0 linux/amd64" } }, go: true },
  "goproxy: no answer": { answers: { ...HEALTHY, ...GO_OK, "go list": { ok: false, out: "403 Forbidden" } }, go: true },
};
const PROJECTS = {
  "no package.json": {},
  "dependencies": { "package.json": JSON.stringify({ dependencies: { a: "1.0.0" } }) },
  "a lockfile": { "package.json": "{}", "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" },
  "no dependencies": { "package.json": "{}" },
};
// Old: main before #983. New: after. Only a registry row over a project with nothing to install changes.
const TABLE = Object.keys(CAUSES).flatMap((cause) => Object.keys(PROJECTS).map((kind) => {
  const narrowed = cause.startsWith("registry") && kind === "no dependencies";
  return { cause, kind, old: "stop", new: narrowed ? "goes on" : "stop" };
}));

test("AC-983-3: WHEN a row is a real blocker THEN the headline still appears (old-versus-new table)", async () => {
  for (const cell of TABLE) {
    const { go, ...given } = CAUSES[cell.cause];
    const log = logger();
    await main([project({ ...PROJECTS[cell.kind], ...(go && { "go.mod": GO }) })], { sys: fakeSys(given), log });
    const seen = STOP.test(log.text()) ? "stop" : "goes on";
    assert.equal(seen, cell.new, `${cell.cause} × ${cell.kind}`);
  }
  assert.deepEqual(TABLE.filter((c) => c.old !== c.new).map((c) => c.cause), ["registry: no answer", "registry: npm missing"], "nothing else narrowed");
  // The repo row: a folder that can't be written stops the build whatever package.json says.
  const repo = { tool: "claude", checkedAt: "2026-12-03T10:00Z", install: false, results: [{ id: "repo", label: "Write the repo", status: "blocked", detail: "x", ladder: [{ rung: 4, text: "The person, last: x" }] }] };
  assert.match(render(repo), STOP);
});

test("AC-983-3: WHEN a project needs an install by any of its files THEN a blocked registry still stops the build", async () => {
  const lock = (file) => ({ "package.json": "{}", [file]: "" });
  const needs = {
    "devDependencies": { "package.json": JSON.stringify({ devDependencies: { a: "1.0.0" } }) },
    "optionalDependencies": { "package.json": JSON.stringify({ optionalDependencies: { a: "1.0.0" } }) },
    "peerDependencies": { "package.json": JSON.stringify({ peerDependencies: { a: "1.0.0" } }) },
    "workspaces": { "package.json": JSON.stringify({ workspaces: ["apps/*"] }) },
    "a package.json that doesn't parse": { "package.json": "{ not json" },
    ...Object.fromEntries(["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lock", "bun.lockb", "pnpm-workspace.yaml"].map((f) => [f, lock(f)])),
  };
  for (const [kind, files] of Object.entries(needs)) {
    const log = logger();
    await main([project(files)], { sys: fakeSys({ answers: { ...HEALTHY, "npm view": FAIL } }), log });
    assert.match(log.text(), STOP, kind);
  }
});

test("AC-983-4: WHEN npm is missing THEN the ladder names npm and why this project needs it, never a Node install", async () => {
  const cases = {
    "package.json declares 2 dependencies": { "package.json": JSON.stringify({ dependencies: { a: "1.0.0" }, devDependencies: { b: "1.0.0" } }) },
    "there's no package.json yet, and the app's scaffold installs its packages": {},
    "pnpm-lock.yaml is here": { "package.json": "{}", "pnpm-lock.yaml": "" },
  };
  for (const [why, files] of Object.entries(cases)) {
    const r = row(await probe(project(files), fakeSys({ answers: HEALTHY, missing: ["npm"] })), "registry");
    assert.equal(r.status, "blocked", why);
    assert.equal(r.detail, "npm isn't installed", why);
    const person = r.ladder.at(-1).text;
    assert.match(person, /^The person, last: Install npm/, why);
    assert.ok(person.includes(`This project needs it: ${why}.`), person);
    assert.doesNotMatch(r.ladder.map((l) => l.text).join("\n"), /Install a Node|nvm install/, why);
  }
});
