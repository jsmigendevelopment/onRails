import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CURL_STARTUP_1053 } from "./fetch-guard-attack-table.mjs";
import { call, GUARD, ROOT, runHook } from "./fetch-guard-test-helpers.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";

const url = "https://example.invalid/data";
const directory = () => realpathSync(tmp("onrails-curl-"));

function check(command, expected, { cwd = ROOT, workdir, home = directory(), env = {} } = {}) {
  const input = workdir === undefined ? call(command) : JSON.stringify({ tool_input: { command, workdir } });
  const result = runHook(process.execPath, [fileURLToPath(new URL(GUARD, ROOT))], input, {
    cwd,
    env: safeEnv({ HOME: home, USERPROFILE: home, CURL_HOME: undefined, XDG_CONFIG_HOME: undefined, APPDATA: undefined, ...env }),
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

test("AC-1053-1: treats a symlinked parent as possible without following it", unixOnly, () => {
  const home = directory();
  const link = join(home, "linked");
  symlinkSync(join(home, "missing"), link);
  check(`curl ${url} | cat`, "startup-config", { home, env: { CURL_HOME: link } });
});

test("AC-1053-1: treats an lstat error other than ENOENT as possible", unixOnly, () => {
  const home = withConfig();
  check(`curl ${url} | cat`, "startup-config", { env: { CURL_HOME: join(home, ".curlrc") } });
});
