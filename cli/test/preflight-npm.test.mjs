import assert from "node:assert/strict";
import { mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkRegistry } from "../../scripts/preflight-registry.mjs";
import { commandFor } from "../../scripts/preflight-sys.mjs";
import { findCommand } from "../src/system.mjs";
import { spawnSync } from "./child.mjs";
import { put, read, safePath, tmp } from "./helpers.mjs";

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
  const run = async ({ settings = {}, local = true, markedRead = false } = {}) => {
    put(root, "requests.jsonl", "");
    const session = { ...env, npm_config_cache: join(root, "legacy-cache"), npm_config_logs_max: "0",
      npm_config_globalconfig: globalconfig, npm_config_update_notifier: "false", ...settings };
    const scratch = join(root, "scratch");
    mkdirSync(scratch, { mode: 0o700 });
    const away = { cwd: scratch, env: { GIT_CEILING_DIRECTORIES: root } };
    const calls = [];
    const system = { env: session, platform: process.platform, run(cmd, args, opts) {
      assert.equal(cmd, "npm");
      calls.push({ args, ...opts });
      const result = spawnSync(process.execPath, [realpathSync(npm), ...args], { cwd: opts.cwd, timeout: 5000, encoding: "utf8",
        env: { ...session, ...opts.env, NODE_OPTIONS: `--require "${preload}"`, PREFLIGHT_NPM_REQUESTS: requests } });
      assert.notEqual(result.status, null, result.error?.message);
      return { ok: result.status === 0, out: (result.stdout + result.stderr).trim() };
    } };
    try {
      const row = await checkRegistry(dir, "other", system, "npm", { read: markedRead, away, localGit: local });
      return { calls, row, away, markedRead, requests: read(root, "requests.jsonl").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  };
  const unchanged = () => {
    assert.equal(git("diff", "--name-only"), "");
    assert.equal(git("ls-files", "--others", "--exclude-standard"), "");
  };
  return { dir, home, git, run, unchanged };
}

function expectWriteFlags({ calls, away, markedRead }) {
  assert.deepEqual(calls.map(({ args }) => args[0]), ["config", "view"]);
  for (const { args, env } of calls) {
    assert.deepEqual(env, markedRead ? undefined : away.env, "npm inherits the main probe's environment");
    assert.ok(args.every((arg) => !/^--(?:registry|userconfig)(?:=|$)/.test(arg)), args.join(" "));
    assert.ok(args.includes("--logs-max=0"), args.join(" "));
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
  const settings = { npm_config_logs_dir: join(dir, "logs"), npm_config_logs_max: "1" };
  const result = await run({ settings });
  assert.equal(result.row.status, "ok", result.row.detail);
  expectWriteFlags(result);
  assert.deepEqual(readdirSync(join(dir, "logs")).sort(), logs);
  unchanged();
});

test("AC-1132-1: /back uses the session registry over a marked-read project's .npmrc as main does", needsNpm, async () => {
  const { dir, git, run, unchanged } = fixture();
  put(dir, ".npmrc", "registry=https://project.example.invalid/proxy/\n");
  git("add", ".");
  const withoutMirror = await run({ local: false, markedRead: true });
  assert.deepEqual(withoutMirror.requests, [{ hostname: "project.example.invalid", path: "/proxy/npm" }]);
  const project = await run({ markedRead: true });
  assert.deepEqual(project.requests, withoutMirror.requests);
  assert.deepEqual(project.row, withoutMirror.row);
  expectWriteFlags(project);
  const settings = { npm_config_registry: "https://mirror.example.invalid/mirror/" };
  const baseline = await run({ settings, local: false, markedRead: true });
  const result = await run({ settings, markedRead: true });
  assert.deepEqual(baseline.requests, [{ hostname: "mirror.example.invalid", path: "/mirror/npm" }]);
  assert.deepEqual(result.requests, baseline.requests);
  assert.deepEqual(result.row, baseline.row);
  assert.equal(result.row.status, "ok", result.row.detail);
  expectWriteFlags(result);
  unchanged();
});

test("AC-1132-1: /back sends auth found only in ~/.npmrc as main does", needsNpm, async () => {
  const { home, git, run, unchanged } = fixture();
  put(home, ".npmrc", "registry=https://auth.example.invalid/\n//auth.example.invalid/:_authToken=fixture-token\n");
  git("add", ".");
  const baseline = await run({ local: false });
  const result = await run();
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
  const result = await run({ settings, markedRead: true });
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
