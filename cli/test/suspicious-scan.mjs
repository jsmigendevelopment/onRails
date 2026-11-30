import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(ROOT, "stacks", "tanstack-start", "scripts", "check-suspicious.ts");

/** Runs the scanner from the kit root and reads every finding, including large reports. */
export function scan(root, ...flags) {
  const stderr = join(tmp("onrails-suspicious-"), "stderr");
  // Large finding lists can exceed spawnSync's stderr buffer even when the scanner flushes it.
  const fd = openSync(stderr, "w");
  try {
    const r = spawnSync(process.execPath, [SCRIPT, root, ...flags], {
      cwd: ROOT, encoding: "utf8", env: safeEnv(), stdio: ["ignore", "pipe", fd],
    });
    if (r.status === null && r.error) throw r.error;
    return { status: r.status, out: r.stdout, err: readFileSync(stderr, "utf8") };
  } finally {
    closeSync(fd);
  }
}
