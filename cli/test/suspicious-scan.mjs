import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(ROOT, "stacks", "tanstack-start", "scripts", "check-suspicious.ts");
const CPU_DRIVER = fileURLToPath(new URL("./suspicious-cli-cpu.mjs", import.meta.url));

function run(args, extra, timeout) {
  const stderr = join(tmp("onrails-suspicious-"), "stderr");
  // Large finding lists can exceed spawnSync's stderr buffer even when the scanner flushes it.
  const fd = openSync(stderr, "w");
  try {
    const r = spawnSync(process.execPath, args, {
      cwd: ROOT, encoding: "utf8", env: safeEnv(extra), stdio: ["ignore", "pipe", fd], timeout,
    });
    if (r.status === null && r.error) throw r.error;
    return { status: r.status, out: r.stdout, err: readFileSync(stderr, "utf8") };
  } finally {
    closeSync(fd);
  }
}

/** Runs the scanner from the kit root and reads every finding, including large reports. */
export function scan(root, ...flags) {
  return run([SCRIPT, root, ...flags]);
}

/** Measures CPU across repeated invocations of the CLI entry module, including the file walk and scan. */
export function measureCliGrowth({ small, large, baseline }, substitute, smallBytes) {
  const cpu = join(tmp("onrails-suspicious-"), "cpu");
  const r = run([CPU_DRIVER, cpu, small, large, baseline], {
    ONRAILS_TEST_SCAN_SUBSTITUTE: substitute,
    ONRAILS_TEST_SCAN_SMALL_BYTES: substitute ? String(smallBytes) : undefined,
  }, 180_000);
  assert.equal(r.status, 0, r.err);
  return JSON.parse(readFileSync(cpu, "utf8"));
}
