// Run the same CLI entry module at each size in one child so short runs can share a CPU sample.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { CPU_SAMPLES, cpuMicros, measureScanGrowth } from "./scan-growth.mjs";
import { substituteScan } from "./scan-growth-substitute.mjs";

// The fake scan keeps real file classification and replaces only the text scan.
export { langOf } from "../../stacks/tanstack-start/scripts/suspicious/scan.ts";

const files = new URL("../../stacks/tanstack-start/scripts/suspicious/files.ts", import.meta.url);
const cli = new URL("../check-suspicious.ts", files);
const mode = process.env.ONRAILS_TEST_SCAN_SUBSTITUTE;
const smallBytes = Number(process.env.ONRAILS_TEST_SCAN_SMALL_BYTES);

/** The scanTree replacement for regression tests that inject a slow scanner. */
export function scanText(_file, text) {
  // More work per byte keeps the small substitute visible above the CLI baseline under load.
  substituteScan(mode, text, smallBytes, 80);
  return [];
}

if (mode) {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "./scan.ts" && context.parentURL === files.href) {
        return { url: import.meta.url, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
}

async function sampleCli(root, count) {
  const usage = process.threadCpuUsage ?? process.cpuUsage;
  const start = cpuMicros(usage);
  for (let i = 0; i < count; i++) {
    process.argv = [process.execPath, fileURLToPath(cli), root];
    process.exitCode = 0;
    // A distinct URL forces the real entry module to parse its arguments and run the full CLI again.
    await import(cli.href + "?sample=" + nextRun++);
    assert.ok(process.exitCode === 0 || process.exitCode === 1, `CLI exited with ${process.exitCode}`);
  }
  return (cpuMicros(usage) - start) / count;
}

let nextRun = 0;
async function main() {
  const [output, small, large, baseline] = process.argv.slice(2);
  const runs = [["baseline", baseline, 24], ["small", small, 24], ["large", large, 1]];
  const samples = { small: [], large: [], baseline: [] };
  // Warm all paths, then interleave the sizes so the baseline is sampled under the same load.
  for (const [, root, count] of runs) await sampleCli(root, count);
  for (let i = 0; i < CPU_SAMPLES; i++) {
    for (const [size, root, count] of runs) samples[size].push(await sampleCli(root, count));
  }
  const times = measureScanGrowth((size) => samples[size].shift(), "small", "large", "baseline");
  writeFileSync(output, JSON.stringify(times));
  process.exitCode = 0;
}

// The substitute imports this module while the CLI runs, so evaluation cannot await the CLI.
main().catch((error) => {
  process.stderr.write(error.stack + "\n");
  process.exitCode = 1;
});
