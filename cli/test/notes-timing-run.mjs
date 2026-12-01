import { once } from "node:events";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

export const timing = "cli/test/check-notes-attack.test.mjs";

/** Runs the notes timing file with a TAP log and an isolated child environment. */
export async function runNotesTiming(cwd, ...args) {
  const log = join(tmp("onrails-notes-timing-"), "tap");
  const fd = openSync(log, "w");
  let child;
  try {
    // Use a file so the runner works in sandboxes that deny subprocess pipes.
    // Only explicit arguments may select cases. An unfiltered copy reports all registered names.
    child = spawn(process.execPath, ["--test-reporter=tap", ...args, timing], {
      cwd,
      env: safeEnv({
        NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined,
        ONRAILS_NOTES_CASES: args.length === 0 ? "1" : undefined,
      }, { cwd }),
      stdio: ["ignore", fd, fd], timeout: 180_000,
    });
  } finally {
    closeSync(fd);
  }
  const [code, signal] = await once(child, "close");
  return { code, signal, output: readFileSync(log, "utf8") };
}
