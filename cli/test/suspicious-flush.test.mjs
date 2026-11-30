// #926 (fixed in #928): the suspicious-code scanner ended with process.exit(1) right after printing its findings. A reader
// slower than the scanner fills the pipe, Node queues the rest, and exit() dropped it, so AC-882-4 lost findings under
// load. The scanner now sets process.exitCode, so every finding reaches a slow reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../stacks/tanstack-start/scripts/check-suspicious.ts", import.meta.url));

test("#926: WHEN the scanner prints more findings than a pipe holds to a reader that waits THEN the reader gets every one", async () => {
  const dir = join(tmp("onrails-suspicious-"), "many");
  mkdirSync(dir);
  // The text is built here, so this file holds none of the patterns itself.
  const line = ["ev", "al \"$x\"\n"].join("");
  const count = 3000;
  for (let i = 0; i < count; i++) writeFileSync(join(dir, `f${i}.sh`), line);
  const child = spawn(process.execPath, [SCRIPT, dir], { env: safeEnv(), stdio: ["ignore", "ignore", "pipe"] });
  // Read nothing for a second: the pipe fills and the scanner has to wait for this reader.
  child.stderr.pause();
  let err = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => (err += chunk));
  setTimeout(() => child.stderr.resume(), 1000);
  const status = await new Promise((done) => child.on("close", done));
  assert.equal(status, 1);
  assert.equal(err.match(/^\S+:1: dynamic-exec: /gm)?.length, count);
});
