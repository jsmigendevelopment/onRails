import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CURL_STARTUP_1053 } from "./fetch-guard-attack-table.mjs";
import { call, GUARD, preloadOption, ROOT, runCurlHook } from "./fetch-guard-test-helpers.mjs";
import { tmp, unixOnly } from "./helpers.mjs";

const url = "https://example.invalid/data";
const directory = () => realpathSync(tmp("onrails-curl-"));

function check(command, expected, { cwd = ROOT, workdir, home = directory(), env = {} } = {}) {
  const input = workdir === undefined ? call(command) : JSON.stringify({ tool_input: { command, workdir } });
  const result = runCurlHook(process.execPath, [fileURLToPath(new URL(GUARD, ROOT))], input, {
    cwd,
    curlEnv: { HOME: home, USERPROFILE: home, ...env },
  });
  assert.ifError(result.error);
  assert.equal(result.stdout, "");
  assert.equal(result.status, expected === "allowed" ? 0 : 2, JSON.stringify(command) + " " + result.stderr);
  if (expected === "allowed") assert.equal(result.stderr, "");
  if (expected === "startup-config") assert.match(result.stderr, /^blocked curl-startup-config: .* -q\b/);
}

function withConfig(name = ".curlrc") {
  const dir = directory();
  writeFileSync(join(dir, name), "# fixture\n");
  return dir;
}

test("AC-1053-1: requires a leading -q when HOME has .curlrc", () => {
  const home = withConfig();
  check(`curl -s ${url} | jq .`, "startup-config", { home });
});

test("AC-1053-1: preserves HEAD decisions with an empty HOME", () => {
  const home = directory();
  check(`curl -s ${url} | jq .`, "allowed", { home });
  check(`curl -o data.json ${url}`, "allowed", { home });
  check(`curl --disable -s ${url} | jq .`, "denied", { home });
  check(`CURL_HOME=. curl -q ${url} | jq .`, "denied", { home, cwd: home });
});

test("AC-1053-2: allows literal filters with -q or --disable first when HOME has .curlrc", () => {
  const home = withConfig();
  check(`curl -q -s ${url} | jq .`, "allowed", { home });
  check(`curl --disable -s ${url} | jq .`, "allowed", { home });
});

for (const [id, command, fixture, expected] of CURL_STARTUP_1053) {
  test(`${id}: ${command}`, () => {
    const options = fixture === "home" ? { home: withConfig() } : { cwd: withConfig(fixture) };
    check(command.replace(/\bURL\b/, url), expected, options);
  });
}

test("AC-1053-1: only an exact leading option can disable startup config", () => {
  const home = withConfig();
  check(`curl -qs ${url} | cat`, "startup-config", { home });
  check(`curl -s -q ${url} | jq .`, "startup-config", { home });
  check(`curl -q\r -o data.json ${url}`, "startup-config", { home });
  check(["curl", "-o", "data.json", url], "startup-config", { home });
});

test("AC-1053-2: leading disable options preserve standalone file checks", () => {
  const home = withConfig();
  check(`curl -q -o data.json ${url}`, "allowed", { home });
  check(`curl --disable -fsSL ${url} -o data.json`, "allowed", { home });
  check(["curl", "-q", "-o", "bash", url], "allowed", { home });
  check(`curl -q --config options -o data.json ${url}`, "denied", { home });
});

test("AC-1053-1: checks inherited CURL_HOME and XDG_CONFIG_HOME", () => {
  check(`curl ${url} | cat`, "startup-config", { env: { CURL_HOME: withConfig() } });
  check(`curl ${url} | cat`, "startup-config", { env: { XDG_CONFIG_HOME: withConfig("curlrc") } });
});

test("AC-1053-1: checks Windows APPDATA for _curlrc", () => {
  const expected = process.platform === "win32" ? "startup-config" : "allowed";
  check(`curl ${url} | cat`, expected, { env: { APPDATA: withConfig("_curlrc") } });
});

test("AC-1053-1: checks a quoted inline path relative to the tool workdir", () => {
  const workdir = directory();
  mkdirSync(join(workdir, "curl config"));
  writeFileSync(join(workdir, "curl config", ".curlrc"), "# fixture\n");
  check(`CURL_HOME='curl config' curl ${url} | cat`, "startup-config", { workdir });
});

test("AC-1053-1: preserves empty-config decisions for overridden directories", () => {
  check(`CURL_HOME=. curl -q ${url} | jq .`, "denied", {
    cwd: directory(), env: { CURL_HOME: withConfig() },
  });
  check(`CURL_HOME=. CURL_HOME=missing curl -q ${url} | jq .`, "denied", { cwd: withConfig() });
});

test("AC-1053-1: treats an unresolvable inline config path as possible", () => {
  check(`CURL_HOME="$dir" curl ${url} | cat`, "startup-config");
  check(`CURL_HOME="$dir" curl -q ${url} | cat`, "denied");
});

test("AC-1053-1: treats a dangling link as possible without following it", unixOnly, () => {
  const home = directory();
  symlinkSync(join(home, "missing"), join(home, ".curlrc"));
  check(`curl ${url} | cat`, "startup-config", { home });
});

test("AC-1053-1: allows a config path under a dangling symlink parent", unixOnly, () => {
  const home = directory();
  const link = join(home, "linked");
  symlinkSync(join(home, "missing"), link);
  // Resolving the config path returns ENOENT, so curl has no config to read here.
  check(`curl ${url} | cat`, "allowed", { home, env: { CURL_HOME: link } });
});

test("AC-1053-1: allows a config path with a regular file as its parent", unixOnly, () => {
  const home = withConfig();
  // Resolving the config path returns ENOTDIR, so curl has no config to read here.
  check(`curl ${url} | cat`, "allowed", { env: { CURL_HOME: join(home, ".curlrc") } });
});

function withNestedConfig() {
  const home = directory();
  mkdirSync(join(home, ".config"));
  writeFileSync(join(home, ".config", "curlrc"), "# fixture\n");
  return home;
}

test("AC-1053-1 / R1-1: checks inherited CURL_HOME/.config/curlrc", () => {
  check(`curl ${url} | cat`, "startup-config", { env: { CURL_HOME: withNestedConfig() } });
});

test("AC-1053-1 / R1-1: checks inherited HOME/.config/curlrc", () => {
  check(`curl ${url} | cat`, "startup-config", { home: withNestedConfig() });
});

test("AC-1053-1 / R1-1: checks startup locations assigned in the same command", () => {
  check(`CURL_HOME=. curl ${url} | cat`, "startup-config", { workdir: withNestedConfig() });
  check(`HOME=. curl ${url} | cat`, "startup-config", { workdir: withConfig() });
  check(`HOME=. curl ${url} | cat`, "startup-config", { workdir: withNestedConfig() });
  check(`HOME="$dir" curl ${url} | cat`, "startup-config");
});

test("AC-1053-1 / R1-1: checks both startup paths under the password database home", () => {
  for (const home of [withConfig(), withNestedConfig()]) {
    const NODE_OPTIONS = preloadOption(`
      import os from "node:os";
      import { syncBuiltinESMExports } from "node:module";
      os.userInfo = () => ({ homedir: ${JSON.stringify(home)} });
      syncBuiltinESMExports();
    `);
    check(`curl ${url} | cat`, "startup-config", { env: { NODE_OPTIONS } });
  }
});

test("AC-1053-1 / R3-1: allows ordinary curl fetches when the password database has no home", () => {
  const NODE_OPTIONS = preloadOption(`
    import os from "node:os";
    import { syncBuiltinESMExports } from "node:module";
    os.userInfo = () => { throw new Error("no password database entry"); };
    syncBuiltinESMExports();
  `);
  const home = directory();
  check(`curl ${url} | cat`, "allowed", { home, env: { NODE_OPTIONS } });
  check(`curl -o data.json ${url}`, "allowed", { home, env: { NODE_OPTIONS } });
  writeFileSync(join(home, ".curlrc"), "# fixture\n");
  check(`curl ${url} | cat`, "startup-config", { home, env: { NODE_OPTIONS } });
});

const windowsHome = "C:\\fixture";
const windowsLocations = [
  ["CURL_HOME", ""], ["XDG_CONFIG_HOME", ""], ["HOME", ""],
  ["USERPROFILE", ""], ["APPDATA", ""], ["USERPROFILE", "\\Application Data"],
];

function windowsConfigOption(config) {
  return preloadOption(`
    import fs from "node:fs";
    import os from "node:os";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    Object.defineProperty(process, "platform", { value: "win32" });
    ({ isAbsolute: path.isAbsolute, parse: path.parse, sep: path.sep } = path.win32);
    os.userInfo = () => ({ homedir: "C:\\\\empty" });
    const config = ${JSON.stringify(config)};
    fs.lstatSync = (entry) => {
      if (entry === config || config.startsWith(entry + path.sep)) return { isSymbolicLink: () => false };
      throw Object.assign(new Error("absent fixture"), { code: "ENOENT" });
    };
    syncBuiltinESMExports();
  `);
}

for (const inline of [false, true]) {
  test(`AC-1053-1 / R1-1: checks both Windows config names for ${inline ? "same-command" : "inherited"} paths`, () => {
    for (const [variable, subdir] of windowsLocations) {
      for (const name of [".curlrc", "_curlrc"]) {
        const config = `${windowsHome}${subdir}\\${name}`;
        const env = { HOME: "C:\\empty", USERPROFILE: "C:\\empty", NODE_OPTIONS: windowsConfigOption(config) };
        if (!inline) env[variable] = windowsHome;
        const prefix = inline ? `${variable}='${windowsHome}' ` : "";
        check(`${prefix}curl ${url} | cat`, "startup-config", { env, workdir: "C:\\work" });
      }
    }
  });
}

function homeBelowSymlink() {
  const parent = directory();
  const target = join(parent, "target");
  const link = join(parent, "link");
  mkdirSync(join(target, "home"), { recursive: true });
  symlinkSync(target, link, "dir");
  return join(link, "home");
}

test("AC-1053-1 / R1-2: allows an empty HOME beneath a symlinked parent", unixOnly, () => {
  check(`curl ${url} | cat`, "allowed", { home: homeBelowSymlink() });
});

test("AC-1053-1 / R1-2: denies a config under a symlinked parent while the final entry exists", unixOnly, () => {
  const home = homeBelowSymlink();
  const config = join(home, ".curlrc");
  writeFileSync(config, "# fixture\n");
  check(`curl ${url} | cat`, "startup-config", { home });
  rmSync(config);
  mkdirSync(config);
  check(`curl ${url} | cat`, "startup-config", { home });
  rmSync(config, { recursive: true });
  check(`curl ${url} | cat`, "allowed", { home });
});

test("AC-1053-1 / R1-2: treats ENOENT and ENOTDIR as absent and ELOOP as present", unixOnly, () => {
  const home = directory();
  const file = join(home, "file");
  const missing = join(home, "missing");
  const loop = join(home, "loop");
  writeFileSync(file, "# fixture\n");
  symlinkSync(join(home, "absent"), missing);
  symlinkSync(loop, loop);
  check(`curl ${url} | cat`, "allowed", { home, env: { CURL_HOME: file } });
  check(`curl ${url} | cat`, "allowed", { home, env: { CURL_HOME: missing } });
  check(`curl ${url} | cat`, "startup-config", { home, env: { CURL_HOME: loop } });
});
