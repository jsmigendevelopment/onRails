import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

/** Run Node directly so the command works without a shell on Windows. */
export function runNode(args, options) {
  return new Promise((resolve, reject) => {
    const { signal, ...spawnOptions } = options;
    signal.throwIfAborted();
    const child = spawn(process.execPath, args, {
      stdio: "inherit",
      ...spawnOptions,
    });
    const stop = () => child.kill();
    signal.addEventListener("abort", stop, { once: true });
    child.once("error", reject);
    child.once("close", (code, exitSignal) => {
      signal.removeEventListener("abort", stop);
      if (code === 0) resolve();
      else reject(new Error(`Node exited with ${exitSignal ?? code}`));
    });
  });
}

function mountShortDrive() {
  for (const letter of "ZYXWVUTSRQPONMLKJIHGFED") {
    const drive = `${letter}:`;
    if (existsSync(`${drive}\\`)) continue;
    const mapping = spawnSync("subst", [drive, process.cwd()], {
      encoding: "utf8",
    });
    if (mapping.error) throw mapping.error;
    if (mapping.status === 0) return drive;
  }
  throw new Error(
    "Could not map a drive with subst. Check the available drive letters and run again.",
  );
}

/** Bound Windows path lengths and propagate the preload to Playwright workers. */
export async function runFromShortDrive(args, signal) {
  const drive = mountShortDrive();
  try {
    const preload = `--import=file:///${drive}/scripts/realpath.mjs`;
    const nodeOptions = [process.env.NODE_OPTIONS, preload]
      .filter(Boolean)
      .join(" ");
    await runNode(["scripts/browser.mjs", ...args], {
      cwd: `${drive}\\`,
      env: {
        ...process.env,
        NODE_OPTIONS: nodeOptions,
        ONRAILS_SUBST_DRIVE: drive,
      },
      signal,
    });
  } finally {
    const unmap = spawnSync("subst", [drive, "/d"], { encoding: "utf8" });
    if (unmap.status !== 0) {
      process.stderr.write(
        `Could not release temporary subst drive ${drive}: ${unmap.error ?? unmap.stderr}\n`,
      );
      process.exitCode = 1;
    }
  }
}
