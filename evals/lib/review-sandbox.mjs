import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { commandFor } from "../../.agents/skills/ask/scripts/command-for.mjs";

const SYSTEM_PATH = "/usr/bin:/bin:/usr/local/bin";
const LAUNCH_ENV = { PATH: SYSTEM_PATH };
const runtimeDirs = ["/usr", "/lib", "/lib64", "/bin"];
const systemFiles = ["/etc/ssl/certs", "/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/passwd"];

function contains(root, path) {
  const fromRoot = relative(root, path);
  return !isAbsolute(fromRoot) && fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`);
}

/** Resolve the runner before opening the sandbox. A custom executable can be supplied by path. */
export function reviewerExecutable(bin) {
  if (bin.includes("/")) return realpathSync(resolve(bin));
  const command = commandFor(bin, []);
  if (command.why) throw new Error(`${command.why}. Pass its path with --claude.`);
  return realpathSync(command.file);
}

/** Launch with only an exported checkout, system runtime, and optional dedicated login visible. */
export function sandboxReviewer({ checkout, repo, cases, reviewer, configDir }) {
  const privatePaths = [repo, cases].map((path) => realpathSync(path));
  const mounts = [...runtimeDirs, ...systemFiles, process.execPath, reviewer, ...(configDir ? [configDir] : [])];
  for (const path of mounts.filter((path) => existsSync(path))) {
    const real = realpathSync(path);
    if (privatePaths.some((dir) => contains(real, dir) || contains(dir, real))) {
      throw new Error("A reviewer runtime mount overlaps the source checkout or the held-out cases.");
    }
  }
  return {
    bin: "bwrap",
    cwd: "/",
    env: LAUNCH_ENV,
    args: [
      "--unshare-all", "--unshare-user", "--share-net", "--disable-userns", "--cap-drop", "ALL", "--die-with-parent", "--new-session",
      ...runtimeDirs.flatMap((path) => ["--ro-bind-try", path, path]),
      ...systemFiles.flatMap((path) => ["--ro-bind-try", path, path]),
      "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp",
      "--dir", "/home/reviewer", "--bind", checkout, "/case", "--chdir", "/case",
      "--ro-bind", realpathSync(process.execPath), "/runner/node",
      "--ro-bind", reviewer, "/runner/claude",
      "--clearenv", "--setenv", "HOME", "/home/reviewer",
      "--setenv", "PATH", `/runner:${SYSTEM_PATH}`, "--setenv", "TMPDIR", "/tmp",
      "--setenv", "ONRAILS_NOTIFY_PRINT", "1",
      ...(configDir ? ["--ro-bind", configDir, "/login", "--setenv", "CLAUDE_CONFIG_DIR", "/login"] : []),
      "--", "/runner/claude",
    ],
  };
}
