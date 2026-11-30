// This preload runs only in a timed CLI child. Report CPU time separately from the CLI's output.
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { cpuMicros } from "./scan-growth.mjs";
import { substituteScan } from "./scan-growth-substitute.mjs";

// The fake scan keeps real file classification and replaces only the text scan.
export { langOf } from "../../stacks/tanstack-start/scripts/suspicious/scan.ts";

const files = new URL("../../stacks/tanstack-start/scripts/suspicious/files.ts", import.meta.url);
const cli = new URL("../check-suspicious.ts", files);
const mode = process.env.ONRAILS_TEST_SCAN_SUBSTITUTE;
// Warm the fake outside the measurement so a cold JIT does not dominate its small sample.
if (mode) substituteScan(mode, " ".repeat(32 * 1024));

/** The scanTree replacement for regression tests that inject a slow scanner. */
export function scanText(_file, text) {
  substituteScan(mode, text);
  return [];
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (mode && specifier === "./scan.ts" && context.parentURL === files.href) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== cli.href) return loaded;
    // Start at CLI evaluation, after Node startup, TypeScript stripping and dependency initialization.
    const start = `import { startCliCpu } from ${JSON.stringify(import.meta.url)}; startCliCpu();\n`;
    return { ...loaded, source: start + Buffer.from(loaded.source).toString("utf8") };
  },
});

/** Starts the measurement before the CLI parses arguments and walks, reads or scans files. */
export function startCliCpu() {
  // A fresh CLI can still have background V8 work at startup. The scanner itself runs on this thread.
  const usage = process.threadCpuUsage ?? process.cpuUsage;
  const start = cpuMicros(usage);
  process.on("exit", () => writeFileSync(process.env.ONRAILS_TEST_SCAN_CPU_FILE, String(cpuMicros(usage) - start)));
}
