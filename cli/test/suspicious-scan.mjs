import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(ROOT, "stacks", "tanstack-start", "scripts", "check-suspicious.ts");
const CPU_PRELOAD = new URL("./suspicious-cli-cpu.mjs", import.meta.url).href;

function run(root, flags, timing) {
  const stderr = join(tmp("onrails-suspicious-"), "stderr");
  // Large finding lists can exceed spawnSync's stderr buffer even when the scanner flushes it.
  const fd = openSync(stderr, "w");
  try {
    const args = timing ? ["--import", CPU_PRELOAD, SCRIPT, root] : [SCRIPT, root, ...flags];
    const env = safeEnv(timing);
    const r = spawnSync(process.execPath, args, {
      cwd: ROOT, encoding: "utf8", env, stdio: ["ignore", "pipe", fd],
      ...(timing && { timeout: 30_000 }),
    });
    if (r.status === null && r.error) throw r.error;
    return { status: r.status, out: r.stdout, err: readFileSync(stderr, "utf8") };
  } finally {
    closeSync(fd);
  }
}

/** Runs the scanner from the kit root and reads every finding, including large reports. */
export function scan(root, ...flags) {
  return run(root, flags);
}

/** Measures CLI CPU time, including file walking, reading and preparation. */
export function sampleCliCpu(root, substitute) {
  const cpu = join(tmp("onrails-suspicious-"), "cpu");
  const r = run(root, [], { ONRAILS_TEST_SCAN_CPU_FILE: cpu, ONRAILS_TEST_SCAN_SUBSTITUTE: substitute });
  assert.ok(r.status === 0 || r.status === 1, r.err);
  return Number(readFileSync(cpu, "utf8"));
}
