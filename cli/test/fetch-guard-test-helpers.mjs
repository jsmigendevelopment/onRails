import { closeSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

export const ROOT = new URL("../../", import.meta.url);
export const GUARD = ".agents/skills/ask/scripts/fetch-guard.mjs";
export const hookFiles = tmp("onrails-fetch-guard-");
const inputPath = join(hookFiles, "input.json");
const stdoutPath = join(hookFiles, "stdout");
const stderrPath = join(hookFiles, "stderr");

export function preloadOption(source) {
  const path = join(tmp("onrails-curl-preload-"), "preload.mjs");
  writeFileSync(path, source);
  return `--import=${pathToFileURL(path).href}`;
}

const passwdHome = realpathSync(tmp("onrails-passwd-home-"));
const curlFixtureEnv = {
  HOME: passwdHome,
  USERPROFILE: passwdHome,
  CURL_HOME: undefined,
  XDG_CONFIG_HOME: undefined,
  APPDATA: undefined,
  NODE_OPTIONS: preloadOption(`
    import os from "node:os";
    import { syncBuiltinESMExports } from "node:module";
    os.userInfo = () => ({ homedir: ${JSON.stringify(passwdHome)} });
    syncBuiltinESMExports();
  `),
};

export function runHook(program, args, input, options = {}) {
  // Give the child file descriptors so the hook can run in sandboxes that block socket pairs.
  writeFileSync(inputPath, input);
  const stdio = [openSync(inputPath, "r"), openSync(stdoutPath, "w"), openSync(stderrPath, "w")];
  let result;
  try {
    result = spawnSync(program, args, { timeout: 5000, env: safeEnv(), ...options, stdio });
  } finally {
    for (const fd of stdio) closeSync(fd);
  }
  return { ...result, stdout: readFileSync(stdoutPath, "utf8"), stderr: readFileSync(stderrPath, "utf8") };
}

export function runCurlHook(program, args, input, { curlEnv, ...options } = {}) {
  const env = { ...safeEnv(), ...curlFixtureEnv, ...curlEnv };
  if (process.platform === "win32") {
    // Node picks one value for each case-insensitive key when spawning on Windows.
    for (const name of Object.keys(env)) {
      if (name !== name.toUpperCase() && Object.hasOwn(curlFixtureEnv, name.toUpperCase())) delete env[name];
    }
  }
  return runHook(program, args, input, { ...options, env });
}

export const call = (command, tool_name = "Bash") => JSON.stringify({ tool_name, tool_input: { command } });
