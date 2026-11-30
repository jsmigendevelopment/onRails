import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

export const ROOT = new URL("../../", import.meta.url);
export const GUARD = ".agents/skills/ask/scripts/fetch-guard.mjs";
export const hookFiles = tmp("onrails-fetch-guard-");
const inputPath = join(hookFiles, "input.json");
const stdoutPath = join(hookFiles, "stdout");
const stderrPath = join(hookFiles, "stderr");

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

export const call = (command, tool_name = "Bash") => JSON.stringify({ tool_name, tool_input: { command } });
