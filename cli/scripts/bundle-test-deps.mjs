import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const cli = join(import.meta.dirname, "..");
const kit = join(cli, "kit");
// The gate permits only cli/kit as generated output. The package allowlist ships just the kit files.
const install = mkdtempSync(join(kit, "test-deps-"));
try {
  for (const file of ["package.json", "package-lock.json"]) {
    copyFileSync(join(cli, file), join(install, file));
  }
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Run npm run bundle to prepare the CLI test dependencies.");
  const result = spawnSync(process.execPath, [npm, "ci", "--ignore-scripts", "--include=dev", "--no-audit", "--no-fund"], {
    cwd: install, stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`CLI test dependency install failed (${result.signal ?? result.status})`);
  renameSync(join(install, "node_modules"), join(kit, "node_modules"));
} finally {
  rmSync(install, { recursive: true, force: true });
}
