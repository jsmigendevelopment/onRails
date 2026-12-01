// #1158: show what a Go AC test does on main using local modules with no dependencies.
import { accessSync, constants, statSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findCommand } from "../src/system.mjs";
import { execFileSync, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

export const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
export const SKILL = new URL("../../.agents/skills/pr-review/SKILL.md", import.meta.url);
export const GO = findGo();
export const GO_REQUIRED = { skip: GO ? false : "Go executable not found. Set ONRAILS_TEST_GO to its full path." };
export const GO_MOD = "module example.invalid/check\n\ngo 1.20\n";
export const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
  cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }),
});

function findGo() {
  const windows = process.platform === "win32";
  const name = windows ? "go.exe" : "go";
  const home = userInfo().homedir;
  return [
    process.env.ONRAILS_TEST_GO,
    ...(windows ? [] : ["/usr/local/go/bin/go", "/usr/lib/go/bin/go"]),
    join(home, ".local", "go", "bin", name),
    join(home, "go", "bin", name),
    ...(windows ? ["C:\\Program Files\\Go\\bin\\go.exe"] : []),
    // Keep Go installed in the preload's system folders, such as /usr/bin.
    findCommand("go"),
  ].find((file) => {
    if (!file || !isAbsolute(file)) return false;
    try {
      if (!statSync(file).isFile()) return false;
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function writeFiles(dir, files) {
  for (const [path, source] of Object.entries(files)) {
    if (typeof source === "string") put(dir, path, source);
    else source(dir);
  }
}

export function fixture(main, head) {
  const dir = tmp("onrails-go-repo-");
  git(dir, "init", "-q", "-b", "main");
  writeFiles(dir, { "go.mod": GO_MOD, ...main });
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main");
  git(dir, "switch", "-qc", "head");
  writeFiles(dir, head);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "head");
  return dir;
}

export function run(dir, extra = {}, options) {
  const scratch = tmp("onrails-go-scratch-");
  const argv = ["--head", "head", "--base", "main"];
  const args = options ? ["--input-type=module", "--eval", `
    import { runReview } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};
    process.exitCode = await runReview(${JSON.stringify(argv)}, ${JSON.stringify(options)});
  `] : [SCRIPT, ...argv];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch, ...extra }, { bins: GO ? [dirname(GO)] : [] }),
  });
  return { status, output: stdout + stderr };
}

export const goTest = (pkg, body) => `package ${pkg}\nimport "testing"\n${body}\n`;
export const jsTest = `import { test } from "node:test";\ntest("AC-12-8: JS ran", () => {});\n`;
