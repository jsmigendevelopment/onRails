import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { previewUrl, requireAccess } from "./preview-target.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const dryRun = args.length === 1 && args[0] === "--dry-run";

function run(file, command, env) {
  const result = spawnSync(process.execPath, [file, ...command], {
    cwd: root,
    stdio: "inherit",
    env,
    timeout: 300_000,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${file} exited with ${result.status ?? result.signal}.`);
}

async function deploy() {
  if (args.length && !dryRun)
    throw new Error("Usage: pnpm deploy:test [--dry-run]");
  const env = { ...process.env, SITE_PREVIEW: "1" };
  if (env.WRANGLER_AUTH === "oauth") delete env.CLOUDFLARE_API_TOKEN;

  const config = JSON.parse(readFileSync(join(root, "wrangler.json"), "utf8"));
  const preview = dryRun ? undefined : previewUrl(config, env.SITE_URL);
  if (preview) await requireAccess(preview);

  const cache = join(root, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  const scratch = mkdtempSync(join(cache, "onrails-astro-preview-"));
  const assets = join(scratch, "assets");
  try {
    run("node_modules/astro/bin/astro.mjs", ["build", "--outDir", assets], env);
    appendFileSync(
      join(assets, "_headers"),
      "\n/*\n  X-Robots-Tag: noindex, nofollow\n",
    );
    const command = ["deploy", "--env", "preview", "--assets", assets];
    if (dryRun)
      command.push("--dry-run", "--outdir", join(scratch, "wrangler"));
    run("node_modules/wrangler/bin/wrangler.js", command, env);
    if (preview) await requireAccess(preview);
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

try {
  await deploy();
} catch (error) {
  process.stderr.write(`Preview deploy: ${error.message}\n`);
  process.exitCode = 1;
}
