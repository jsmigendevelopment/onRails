// #1196: /back's npm config read goes through the user's own npm launcher, never a wrapper around it (#1172 wrapped it
// and broke dispatch). Both tests start a real launcher: corepack's npm shim, and npm's own prefix-helper launcher. The
// npm-cli.js each one ends up starting is a recording fake, so nothing reaches a registry.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { realSys } from "../../.agents/skills/ask/scripts/preflight-sys.mjs";
import { spawnSync } from "./child.mjs";
import { put, safePath } from "./helpers.mjs";
import { backSys, fixture } from "./preflight-back-fixture.mjs";

// The test run's copy of node has npm next to it, linked to the real npm-cli.js (safe-path-preload.mjs).
const npmLink = join(dirname(process.execPath), "npm");
const npmPackage = existsSync(npmLink) ? dirname(dirname(realpathSync(npmLink))) : null;
const corepack = npmPackage && join(dirname(npmPackage), "corepack", "dist", "corepack.js");
const launcher = npmPackage && join(npmPackage, "bin", "npm");
const DISCOVER = ["config", "get", "cache", "logs-dir", "--logs-max=0"];
const VIEW = ["view", "npm", "dist-tags.latest", "--prefer-online", "--fetch-retries=0", "--fetch-timeout=10000"];
const skip = (what, found) => (process.platform === "win32" ? `${what} is started here as a POSIX launcher` : !found && `no ${what} next to this Node`);

/** A recording npm-cli.js: each start appends its argv to rec, and answers like npm, with npm's default folders. */
function recordingCli(file, rec, name) {
  put(dirname(file), "npm-cli.js", `#!/usr/bin/env node
const args = process.argv.slice(2);
require("fs").appendFileSync(${JSON.stringify(rec)}, JSON.stringify({ npm: ${JSON.stringify(name)}, args }) + "\\n");
const cache = require("path").join(require("os").homedir(), ".npm");
if (args[0] === "--version") console.log("10.0.0");
else if (args[2] === "cache") console.log("cache=" + cache + "\\nlogs-dir=" + cache + "/_logs");
else if (args[0] === "config") console.log("https://registry.example.invalid/");
else console.log("11.0.0");
`);
  chmodSync(file, 0o755);
}

/** Runs /back's preflight on a marked-read fixture with npm started for real. Returns the registry row and npm's argv. */
async function backWith(fixed, env, rec) {
  const fake = backSys({ env });
  const npm = realSys({ env });
  const issued = [];
  const result = await fixed.run({ flags: ["--record-local", "--json"], system: { ...fake, run(cmd, args, opts) {
    if (cmd !== "npm") return fake.run(cmd, args, opts);
    issued.push(args);
    return npm.run(cmd, args, opts);
  } } });
  assert.equal(result.code, 0, result.output);
  const ran = existsSync(rec) ? readFileSync(rec, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { row: JSON.parse(result.output).results.find(({ id }) => id === "registry"), issued, ran };
}

test("AC-1196-3: WHEN npm is selected through `corepack enable npm` on a marked-read checkout THEN /back queries the registry the way main does, and doesn't report it limited", { skip: skip("corepack", corepack && existsSync(corepack)) }, async () => {
  const fixed = fixture();
  const { root, dir, env } = fixed;
  assert.equal((await fixed.run({ flags: ["--mark-read"] })).code, 0);
  put(dir, "package.json", '{"packageManager":"npm@10.0.0"}');
  const bin = join(root, "bin");
  mkdirSync(bin);
  const made = spawnSync(process.execPath, [corepack, "enable", "npm", "--install-directory", bin], { env: { ...env, NODE_DISABLE_COMPILE_CACHE: "1" }, encoding: "utf8", timeout: 20000 });
  assert.equal(made.status, 0, made.stderr);
  // corepack's own cache, filled ahead so it reuses npm 10.0.0 and never downloads one.
  const home = join(root, "corepack");
  const version = join(home, "v1", "npm", "10.0.0");
  const rec = join(root, "npm-calls");
  recordingCli(join(version, "bin", "npm-cli.js"), rec, "corepack's npm 10.0.0");
  put(version, "package.json", '{"name":"npm","version":"10.0.0"}');
  put(version, ".corepack", JSON.stringify({ locator: { name: "npm", reference: "10.0.0" }, bin: { npm: "./bin/npm-cli.js" }, hash: "sha512.fixture" }));
  const npmEnv = { ...env, PATH: safePath(bin), COREPACK_HOME: home, COREPACK_ENABLE_NETWORK: "0", COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
    // corepack turns on Node's compile cache, which would leave a folder in the shared temp folder.
    NODE_DISABLE_COMPILE_CACHE: "1" };
  const { row, issued, ran } = await backWith(fixed, npmEnv, rec);
  assert.deepEqual([row.status, row.detail], ["ok", "registry.example.invalid answered"]);
  assert.equal(row.recordable, undefined);
  assert.deepEqual(issued.slice(1, 3), [["config", "get", "registry"], VIEW], "main's registry commands");
  assert.deepEqual(ran.map(({ args }) => args), issued, "every npm command went through corepack's npm");
  assert.deepEqual(ran[0].args, DISCOVER);
});

test("AC-1196-4: WHEN a second npm install sits under the configured global prefix (Windows npm.cmd prefix helper) THEN the config read and the real commands use the same npm", { skip: skip("npm launcher", launcher && existsSync(launcher)) }, async () => {
  const fixed = fixture();
  const { root, env } = fixed;
  assert.equal((await fixed.run({ flags: ["--mark-read"] })).code, 0);
  // npm's own launcher, in the layout Node's Windows installer ships: node, npm and node_modules/npm in one folder.
  // It asks node for dirname(execPath), so node is a hard link or a copy, never a symlink, which Linux resolves.
  const nodeDir = join(root, "node");
  mkdirSync(join(nodeDir, "node_modules"), { recursive: true });
  try {
    linkSync(process.execPath, join(nodeDir, "node"));
  } catch {
    // Another file system: a copy runs the same.
    copyFileSync(process.execPath, join(nodeDir, "node"));
  }
  copyFileSync(launcher, join(nodeDir, "npm"));
  chmodSync(join(nodeDir, "npm"), 0o755);
  // The real npm package, so the launcher runs the real npm-prefix.js and its config loader.
  symlinkSync(npmPackage, join(nodeDir, "node_modules", "npm"), "dir");
  const prefix = join(root, "prefix");
  const rec = join(root, "npm-calls");
  recordingCli(join(prefix, "node_modules", "npm", "bin", "npm-cli.js"), rec, "the prefix npm");
  // A registry nothing listens on: if the bundled npm ran instead, its view fails here rather than going out.
  const npmEnv = { ...env, PATH: safePath(nodeDir), npm_config_prefix: prefix, npm_config_registry: "http://127.0.0.1:9/",
    NODE_DISABLE_COMPILE_CACHE: "1" };
  const { row, issued, ran } = await backWith(fixed, npmEnv, rec);
  assert.equal(row.status, "ok", row.detail);
  assert.deepEqual(issued.slice(0, 3), [DISCOVER, ["config", "get", "registry"], VIEW]);
  assert.deepEqual(ran, issued.map((args) => ({ npm: "the prefix npm", args })), "the read and the registry commands ran the same npm");
});
