#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const commands = new Map([
  ["writing", ["resolve-voice", "check-prose", "check-notes", "check-outline"]],
  ["figures", ["check-spec", "equivalent", "render", "check-svg"]],
]);

/** Run a supported reference command with its original arguments and streams. */
export function forwardTool(group, command, args) {
  const path = fileURLToPath(new URL(`./${group}/scripts/${command}.mjs`, import.meta.url));
  const result = spawnSync(process.execPath, [path, ...args], { stdio: "inherit" });
  if (result.error) process.stderr.write(`${result.error.message}\n`);
  return result.status ?? 1;
}

/** Dispatch the command selected by the package CLI or the offline entry point. */
export function runReferenceTool([group, command, ...args]) {
  if (commands.get(group)?.includes(command)) return forwardTool(group, command, args);
  for (const [name, choices] of commands) {
    process.stderr.write(`Usage: onrails ${name} <${choices.join("|")}> [args...]\n`);
  }
  return 2;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runReferenceTool(process.argv.slice(2));
}
