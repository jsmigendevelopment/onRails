import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

import { runFromShortDrive, runNode } from "./browser-process.mjs";

const [command, ...args] = process.argv.slice(2);
if (
  !["test", "lighthouse", "gate"].includes(command) ||
  (command !== "test" && args.length)
) {
  throw new Error(
    "Use node scripts/browser.mjs test|lighthouse|gate. The test command accepts Playwright filters.",
  );
}

const controller = new AbortController();
const stop = (signal) =>
  controller.abort(new Error(`Interrupted by ${signal}`));
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

async function checkBuild(signal) {
  const reports = resolve("test-results");
  await mkdir(reports, { recursive: true });
  const run = await mkdtemp(join(reports, "browser-"));
  const outDir = join(run, "site");
  const cacheDir = join(run, "cache");
  const { build, preview } = await import("astro");

  let server;
  try {
    await build({ outDir, cacheDir });
    signal.throwIfAborted();
    // Port 0 lets the OS allocate a free port atomically, even across parallel runs.
    server = await preview({
      outDir,
      cacheDir,
      server: { host: "127.0.0.1", port: 0 },
    });
    const origin = `http://127.0.0.1:${server.port}`;

    if (command !== "lighthouse") {
      const require = createRequire(import.meta.url);
      const env = {
        ...process.env,
        ONRAILS_BROWSER_URL: origin,
        ONRAILS_BROWSER_OUTPUT: join(run, "playwright"),
      };
      await runNode(
        [require.resolve("@playwright/test/cli"), "test", ...args],
        { env, signal },
      );
    }
    if (command !== "test") {
      const { checkJavaScript } = await import("./check-budget.mjs");
      const { checkLighthouse } = await import("./lighthouse.mjs");
      await checkJavaScript(outDir);
      await checkLighthouse(origin, join(run, "lighthouse"), signal);
    }
  } finally {
    try {
      await server?.stop();
    } finally {
      await Promise.all(
        [outDir, cacheDir].map((dir) =>
          rm(dir, { recursive: true, force: true }),
        ),
      );
    }
  }
}

try {
  if (
    process.platform === "win32" &&
    process.env.ONRAILS_SUBST_DRIVE !== process.cwd().slice(0, 2).toUpperCase()
  ) {
    await runFromShortDrive([command, ...args], controller.signal);
  } else {
    await checkBuild(controller.signal);
  }
} finally {
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
}
