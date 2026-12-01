import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, tmp } from "./helpers.mjs";
import { ownNode } from "./safe-path-preload.mjs";

export const check = new URL("../../.agents/skills/ask/scripts/preflight-identity.mjs", import.meta.url);
const cli = new URL("../bin/cli.mjs", import.meta.url);
export const guide = ".agents/skills/secrets/references/agent-identity.md";
export const auth = (body, headers = "", status = "200 OK") =>
  `HTTP/2.0 ${status}\r\nContent-Type: application/json\r\n${headers}\r\n${JSON.stringify(body)}\n`;
export const person = { login: "loop-agent" };
const broadScopes = "X-OAuth-Scopes: read:org, repo\r\n";
export const broad = auth(person, broadScopes);
const broadOwner = auth({ login: "acme" }, broadScopes);
const stack = (level) => `## Automation level\n\n- **Level:** ${level}\n`;

export function capture(file, args, cwd, env) {
  const dir = tmp(), out = join(dir, "stdout"), err = join(dir, "stderr");
  const stdout = openSync(out, "w"), stderr = openSync(err, "w");
  try {
    const result = spawnSync(file, args, { cwd, env, stdio: ["ignore", stdout, stderr], timeout: 20000 });
    assert.ifError(result.error);
    return { status: result.status, stdout: readFileSync(out, "utf8"), stderr: readFileSync(err, "utf8") };
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
}

export function fixture({ user = broadOwner, installation, delay = 0, userCode = 0, extraError = "", remote = "https://github.com/Acme/project.git",
  originUrls = remote ? [remote] : [], pushUrls = originUrls, level = "full", profile, extraEnv = {} } = {}) {
  const root = tmp(), bin = join(root, "bin"), dir = join(root, "project"), here = join(root, "terminal");
  put(dir, "docs/stack.md", stack(level));
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "reply.bin"), Buffer.from(user));
  // Separate Git roots keep the fake tools outside both even when TMPDIR is in a checkout.
  for (const repo of [dir, here]) mkdirSync(join(repo, ".git"), { recursive: true });
  if (profile !== undefined) put(dir, "docs/profile.toml", profile);
  fake(bin, "gh", `#!/usr/bin/env node
const { readFileSync, writeFileSync, writeSync } = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") writeSync(1, "gh version 2.0.0\\n");
if (args[0] !== "api") process.exit(0);
const endpoint = args.at(-1);
if (endpoint === "user" && args.includes("--include")) {
  const reply = () => {
    writeFileSync(1, readFileSync(${JSON.stringify(join(root, "reply.bin"))}));
    writeSync(2, ${JSON.stringify(extraError)});
    process.exitCode = ${userCode};
  };
  if (${delay}) setTimeout(reply, ${delay});
  else reply();
} else if (endpoint === "installation/repositories" && args.includes("--include")) {
  writeSync(1, ${JSON.stringify(installation ?? "")});
  process.exitCode = ${installation ? 0 : 1};
} else process.exitCode = 1;
`);
  const urls = (values) => values.length ? `${values.join("\n")}\n` : "";
  fake(bin, "git", `#!/usr/bin/env node
const output = ${JSON.stringify({ "remote get-url origin": remote, "remote get-url --all origin": urls(originUrls), "remote get-url --push --all origin": urls(pushUrls) })};
const response = output[process.argv.slice(2).join(" ")];
if (response) require("node:fs").writeSync(1, response);
else process.exitCode = 1;
`);
  const path = (...bins) => [...bins, dirname(ownNode)].join(delimiter);
  const env = { HOME: here, USERPROFILE: here, PATH: path(bin), ...extraEnv };
  const run = (args = [], entry = check) => capture(process.execPath, [fileURLToPath(entry), ...args], entry === check ? dir : here, env);
  return { root, dir, bin, env, path, run, doctor: () => run(["doctor", dir], cli) };
}
