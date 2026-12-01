import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { main } from "../../.agents/skills/ask/scripts/preflight.mjs";
import { checkRegistry } from "../../scripts/preflight-registry.mjs";
import { commandFor, realSys } from "../../scripts/preflight-sys.mjs";
import { findCommand } from "../src/system.mjs";
import { spawn, spawnSync } from "./child.mjs";
import { fake, logger, nodeOnly, put, read, safeEnv, safePath, tmp } from "./helpers.mjs";
import { backSys } from "./preflight-back-fixture.mjs";

// Let npm choose the URL and auth with its own config loader. Only the HTTP edge is fake.
const INTERCEPT = `
const { appendFileSync } = require("node:fs");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { Socket } = require("node:net");
const metadata = { "dist-tags": { latest: "12.0.0" }, versions: { "12.0.0": { name: "npm", version: "12.0.0" } } };
Socket.prototype.connect = () => { throw new Error("unexpected network connection"); };
function request({ hostname, path, headers }) {
  const authorization = [].concat(headers.authorization).join(", ") || undefined;
  appendFileSync(process.env.PREFLIGHT_NPM_REQUESTS, JSON.stringify({ hostname, path, authorization }) + "\\n");
  const req = new EventEmitter();
  req.abort = () => {};
  req.end = () => {
    const res = Readable.from([Buffer.from(JSON.stringify(metadata))]);
    Object.assign(res, { statusCode: 200, statusMessage: "OK", headers: { "content-type": "application/json" }, trailers: {} });
    req.emit("response", res);
  };
  return req;
}
require("node:http").request = require("node:https").request = request;
`;

const npm = process.platform === "win32" ? null : findCommand("npm");
const needsNpm = { skip: !npm && "requires the POSIX npm executable" };

function fixture() {
  const root = tmp("onrails-npm-probe-");
  const dir = join(root, "checkout");
  const home = join(root, "home");
  const requests = join(root, "requests.jsonl");
  const preload = join(root, "intercept.cjs");
  const globalconfig = join(root, "global.npmrc");
  const env = { PATH: safePath(), HOME: home, TMPDIR: root, NODE_DISABLE_COMPILE_CACHE: "1",
    GIT_CONFIG_GLOBAL: join(home, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: "" };
  mkdirSync(home);
  put(root, "global.npmrc", "");
  put(root, "intercept.cjs", INTERCEPT);
  put(dir, "package.json", "{}\n");
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: dir, env, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git("init", "--quiet", "--initial-branch=main");
  const run = async ({ settings = {}, local = true, markedRead = false, scratchName = "scratch", bases, viaBack = false, registry = checkRegistry } = {}) => {
    put(root, "requests.jsonl", "");
    const session = { ...env, npm_config_cache: join(root, "legacy-cache"), npm_config_logs_max: "0",
      npm_config_globalconfig: globalconfig, npm_config_update_notifier: "false", ...settings };
    const scratch = join(root, scratchName);
    mkdirSync(scratch, { mode: 0o700 });
    const away = { cwd: scratch, env: { GIT_CEILING_DIRECTORIES: root } };
    const calls = [];
    const fake = backSys({ env: session });
    const { npmWritePaths } = realSys({ env: session, start: spawn });
    const system = { ...fake, home, npmWritePaths, run(cmd, args, opts) {
      if (viaBack && cmd !== "npm") return fake.run(cmd, args, opts);
      assert.equal(cmd, "npm");
      const result = spawnSync(process.execPath, [realpathSync(npm), ...args], { cwd: opts.cwd, timeout: 5000, encoding: "utf8",
        env: { ...session, ...opts.env, NODE_OPTIONS: `--require "${preload}"`, PREFLIGHT_NPM_REQUESTS: requests } });
      assert.notEqual(result.status, null, result.error?.message);
      calls.push({ args, ...opts, status: result.status });
      return { ok: result.status === 0, out: (result.stdout + result.stderr).trim() };
    } };
    try {
      const log = logger();
      const code = viaBack ? await main([dir, "--if-changed", "--record-local", "--json"], { sys: system, log, bases: [root] }) : null;
      const row = viaBack ? JSON.parse(log.text()).results.find(({ id }) => id === "registry")
        : await registry(dir, "other", system, "npm", { read: markedRead, away, localGit: local, bases });
      return { calls, code, row, away, markedRead, requests: read(root, "requests.jsonl").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  };
  const unchanged = () => {
    assert.equal(git("diff", "--name-only"), "");
    assert.equal(git("ls-files", "--others", "--exclude-standard"), "");
  };
  return { root, dir, home, git, run, unchanged };
}

test("direct registry fixtures reject unexpected non-npm commands", async () => {
  const { run } = fixture();
  const registry = (_dir, _tool, system) => system.run("git", ["status"]);
  await assert.rejects(run({ registry }), { code: "ERR_ASSERTION", actual: "git", expected: "npm" });
});

function expectWriteFlags({ calls, away, markedRead }) {
  assert.deepEqual(calls.map(({ args }) => args[0]), ["config", "view"]);
  for (const { args, env } of calls) {
    assert.deepEqual(env, markedRead ? undefined : away.env, "npm inherits the main probe's environment");
    assert.ok(args.every((arg) => !/^--(?:registry|userconfig)(?:=|$)/.test(arg)), args.join(" "));
    assert.ok(args.every((arg) => !arg.startsWith("--logs-max")), args.join(" "));
    const cache = args.find((arg) => arg.startsWith("--cache="))?.slice("--cache=".length);
    const logs = args.find((arg) => arg.startsWith("--logs-dir="))?.slice("--logs-dir=".length);
    assert.ok(cache && logs && cache !== logs, "separate cache and log locations");
    assert.equal(dirname(cache), away.cwd);
    assert.equal(dirname(logs), away.cwd);
  }
}

test("AC-1132-1: /back leaves tracked npm debug logs untouched even when npm_config_logs_dir points into the checkout", needsNpm, async () => {
  const { dir, git, run, unchanged } = fixture();
  const logs = ["2026-01-01T00_00_00_000Z-debug-0.log", "2026-01-02T00_00_00_000Z-debug-0.log"];
  for (const log of logs) put(dir, `logs/${log}`, "tracked npm log\n");
  git("add", ".");
  const settings = { npm_config_cache: join(dir, "cache"), npm_config_logs_dir: join(dir, "logs"), npm_config_logs_max: "1" };
  const result = await run({ settings });
  assert.equal(result.row.status, "ok", result.row.detail);
  assert.equal(result.calls[0].status, 0, "npm config succeeds");
  expectWriteFlags(result);
  assert.deepEqual(readdirSync(join(dir, "logs")).sort(), logs);
  unchanged();

  const entry = await run({ settings, viaBack: true });
  assert.equal(entry.code, 0, entry.row.detail);
  assert.deepEqual(entry.calls.map(({ args }) => args[0]), ["config", "view"]);
  assert.equal(entry.calls[0].status, 0, "npm config succeeds through /back");
  assert.deepEqual(readdirSync(join(dir, "logs")).sort(), logs);
  unchanged();
});

test("AC-1132-1: /back probes the unmarked project's plain registry URL", needsNpm, async () => {
  const { dir, git, run, unchanged } = fixture();
  put(dir, ".npmrc", "registry=https://packages.example.invalid/npm/\n");
  git("add", ".");
  const result = await run();
  assert.deepEqual(result.requests, [{ hostname: "packages.example.invalid", path: "/npm/npm" }]);
  assert.equal(result.row.status, "ok", result.row.detail);
  unchanged();
});

test("AC-1132-1: /back falls back from a scratch path containing ${USER}", needsNpm, async () => {
  const { root, dir, git, run, unchanged } = fixture();
  git("add", ".");
  const settings = { npm_config_cache: join(dir, "cache"), USER: "fixture-user" };
  const result = await run({ settings, scratchName: "${USER}", bases: [root] });
  assert.equal(result.row.status, "ok", result.row.detail);
  assert.deepEqual(result.calls.map(({ status }) => status), [0, 0]);
  for (const { args } of result.calls) {
    const cache = args.find((arg) => arg.startsWith("--cache="))?.slice("--cache=".length);
    assert.ok(cache && !cache.includes("${"), args.join(" "));
    assert.equal(dirname(dirname(cache)), realpathSync(root));
  }
  unchanged();
});

test("AC-1132-1: /back can use a warm cache outside the checkout while offline", needsNpm, async () => {
  const { run, git, unchanged } = fixture();
  git("add", ".");
  const warmed = await run({ local: false });
  assert.equal(warmed.row.status, "ok", warmed.row.detail);
  assert.equal(warmed.requests.length, 1);
  const result = await run({ settings: { npm_config_offline: "true" } });
  assert.equal(result.row.status, "ok", result.row.detail);
  assert.deepEqual(result.requests, []);
  assert.deepEqual(result.calls.map(({ args }) => args), warmed.calls.map(({ args }) => args));
  unchanged();
});

test("AC-1132-1: /back pins a symlinked log path from npmrc and keeps an outside cache warm", needsNpm, async () => {
  const { root, dir, home, run, git, unchanged } = fixture();
  const alias = join(root, "log-alias");
  put(dir, "logs/2026-01-01T00_00_00_000Z-debug-0.log", "tracked npm log\n");
  symlinkSync(join(dir, "logs"), alias, "dir");
  put(home, ".npmrc", "logs-dir=${LOG_ALIAS}\n");
  git("add", ".");
  assert.equal((await run({ local: false })).row.status, "ok");
  const settings = { LOG_ALIAS: alias, npm_config_offline: "true", npm_config_logs_max: "1" };
  const result = await run({ settings });
  assert.equal(result.row.status, "ok", result.row.detail);
  assert.deepEqual(result.requests, []);
  for (const { args } of result.calls) {
    assert.ok(args.includes(`--logs-dir=${join(result.away.cwd, "npm-logs")}`), args.join(" "));
    assert.ok(args.every((arg) => !arg.startsWith("--cache=")), args.join(" "));
  }
  unchanged();
});

test("AC-1132-1: npm requests metadata from a distinct scoped registry with its auth", needsNpm, async () => {
  const { run, git, unchanged } = fixture();
  git("add", ".");
  const settings = { npm_config_scope: "@scope", npm_config_registry: "https://default.example.invalid/",
    "npm_config_@scope:registry": "https://scoped.example.invalid/mirror/",
    "npm_config_//scoped.example.invalid/mirror/:_authToken": "fixture-token" };
  const baseline = await run({ settings, local: false });
  const result = await run({ settings });
  assert.deepEqual(result.requests, [{ hostname: "scoped.example.invalid", path: "/mirror/npm", authorization: "Bearer fixture-token" }]);
  assert.deepEqual(result.calls.map(({ args }) => args), baseline.calls.map(({ args }) => args));
  assert.equal(result.calls[0].status, 0, "npm config succeeds");
  assert.equal(result.row.status, "ok", result.row.detail);
  unchanged();
});

test("AC-1132-1: /back uses the session registry over a marked-read project's .npmrc as main does", needsNpm, async () => {
  const { dir, git, run, unchanged } = fixture();
  put(dir, ".npmrc", "registry=https://project.example.invalid/proxy/\ncache=./cache\n");
  git("add", ".");
  const withoutMirror = await run({ local: false, markedRead: true });
  assert.deepEqual(withoutMirror.requests, [{ hostname: "project.example.invalid", path: "/proxy/npm" }]);
  const writes = { npm_config_cache: undefined };
  const project = await run({ markedRead: true, settings: writes });
  assert.deepEqual(project.requests, withoutMirror.requests);
  assert.deepEqual(project.row, withoutMirror.row);
  expectWriteFlags(project);
  const settings = { npm_config_registry: "https://mirror.example.invalid/mirror/" };
  const baseline = await run({ settings, local: false, markedRead: true });
  const result = await run({ settings: { ...settings, ...writes }, markedRead: true });
  assert.deepEqual(baseline.requests, [{ hostname: "mirror.example.invalid", path: "/mirror/npm" }]);
  assert.deepEqual(result.requests, baseline.requests);
  assert.deepEqual(result.row, baseline.row);
  assert.equal(result.row.status, "ok", result.row.detail);
  expectWriteFlags(result);
  unchanged();
});

test("AC-1132-1: /back sends auth found only in ~/.npmrc as main does", needsNpm, async () => {
  const { dir, home, git, run, unchanged } = fixture();
  put(home, ".npmrc", "registry=https://auth.example.invalid/\n//auth.example.invalid/:_authToken=fixture-token\n");
  git("add", ".");
  const baseline = await run({ local: false });
  const result = await run({ settings: { npm_config_cache: join(dir, "cache") } });
  assert.deepEqual(baseline.requests, [{ hostname: "auth.example.invalid", path: "/npm", authorization: "Bearer fixture-token" }]);
  assert.deepEqual(result.requests, baseline.requests);
  assert.deepEqual(result.row, baseline.row);
  assert.equal(result.row.status, "ok", result.row.detail);
  expectWriteFlags(result);
  unchanged();
});

test("AC-1132-1: /back preserves an inherited workspace selector as main does", needsNpm, async () => {
  const { dir, git, run, unchanged } = fixture();
  put(dir, "package.json", '{"name":"checkout","workspaces":["packages/*"]}\n');
  put(dir, "packages/child/package.json", '{"name":"child"}\n');
  git("add", ".");
  const settings = { NPM_CONFIG_WORKSPACE: "child", npm_config_registry: "https://workspace.example.invalid/" };
  const baseline = await run({ settings, local: false, markedRead: true });
  const result = await run({ settings: { ...settings, npm_config_cache: join(dir, "cache") }, markedRead: true });
  assert.deepEqual(baseline.requests, [{ hostname: "workspace.example.invalid", path: "/npm" }]);
  assert.deepEqual(result.requests, baseline.requests);
  assert.deepEqual(result.row, baseline.row);
  assert.equal(result.row.status, "ok", result.row.detail);
  expectWriteFlags(result);
  unchanged();
});

test("npm cache and log paths pass through the Windows shim as single arguments", () => {
  const bin = tmp("onrails-npm-bin-");
  put(bin, "npm.cmd", "");
  const platform = "win32";
  const env = { PATH: bin, PATHEXT: ".CMD" };
  const cache = "--cache=C:\\Users\\Fixture Name\\Temp\\probe\\npm-cache";
  const logs = "--logs-dir=C:\\Users\\Fixture Name\\Temp\\probe\\npm-logs";
  const how = commandFor("npm", ["view", "npm", cache, logs, "--logs-max=0"], { platform, env });
  assert.equal(how.args[4], `""${join(bin, "npm.cmd")}" view npm "${cache}" "${logs}" --logs-max=0"`);
  assert.throws(() => commandFor("npm", ["view", "--cache=C:\\Temp\\%PATH%"], { platform, env }), /plain words/);
});

const windows = process.platform === "win32";
const npmInstall = windows ? join(dirname(process.execPath), "node_modules", "npm")
  : npm && dirname(dirname(realpathSync(npm)));

test("AC-1132-1: the npm config probe follows the launcher to the prefix install", {
  skip: !(npmInstall && existsSync(join(npmInstall, "bin", "npm-prefix.js"))) && "requires npm with the prefix helper",
}, async () => {
  const root = tmp("onrails-npm-launcher-");
  const bin = join(root, "node");
  const prefix = join(root, "prefix");
  const bundled = join(bin, "node_modules", "npm");
  const selected = join(prefix, "node_modules", "npm");
  const bundledCache = join(root, "bundled-cache");
  const selectedCache = join(root, "selected-cache");
  for (const [install, cache] of [[bundled, bundledCache], [selected, selectedCache]]) {
    mkdirSync(install, { recursive: true });
    for (const path of ["bin", "lib", "package.json"]) {
      cpSync(join(npmInstall, path), join(install, path), { recursive: true });
    }
    symlinkSync(join(npmInstall, "node_modules"), join(install, "node_modules"), "junction");
    put(install, "npmrc", `cache=${cache}\n`);
  }
  if (windows) {
    nodeOnly(bin);
    cpSync(join(bundled, "bin", "npm.cmd"), join(bin, "npm.cmd"));
  } else {
    // cmd.exe is unavailable on POSIX. Run its two Node invocations with the real npm scripts.
    fake(bin, "npm", `#!/bin/sh
prefix=$("$FIXTURE_NODE" "$FIXTURE_NPM/bin/npm-prefix.js")
cli="$prefix/node_modules/npm/bin/npm-cli.js"
[ -f "$cli" ] || cli="$FIXTURE_NPM/bin/npm-cli.js"
exec "$FIXTURE_NODE" "$cli" "$@"
`);
  }
  put(root, "user.npmrc", "");
  put(root, "global.npmrc", "");
  const { PATH, SystemRoot, ComSpec } = safeEnv({}, { bins: [bin] });
  const env = { PATH, SystemRoot, ComSpec, HOME: root, USERPROFILE: root, TMPDIR: root, TEMP: root, TMP: root,
    npm_config_prefix: prefix, npm_config_userconfig: join(root, "user.npmrc"), npm_config_globalconfig: join(root, "global.npmrc"),
    npm_config_logs_max: "0", npm_config_update_notifier: "false", NODE_DISABLE_COMPILE_CACHE: "1",
    FIXTURE_NODE: process.execPath, FIXTURE_NPM: bundled };
  const sys = realSys({ env, start: spawn });
  const args = ["config", "get", "cache"];
  const opts = { cwd: root, timeout: 5000 };
  assert.deepEqual(await sys.npmWritePaths(args, opts), { ok: true, out: JSON.stringify({ cache: selectedCache, logs: null }) });
});
