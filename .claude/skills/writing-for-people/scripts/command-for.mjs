// How push-secrets.mjs and setup-github.mjs start gh and npx: by the full path on PATH, never a copy the repo ships
// (#237, #238). The rule of toolPath and launch in the CLI's system.mjs, which skill scripts can't import. The master
// is .agents/skills/secrets/scripts/command-for.mjs; scripts/sync-skills.mjs copies it next to setup-github.mjs,
// agent-files.mjs and every research-library.mjs (#274).
import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";

/** The nearest folder at or above start that holds .git, or null. */
export function repoRoot(start) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

// A folder's real path, or null when it doesn't exist (then it holds no tool).
function realDir(dir) {
  try {
    return realpathSync(dir);
  } catch {
    return null;
  }
}
// True when dir is root or inside it. Only a ".." path segment leaves root.
function within(dir, root) {
  const rel = relative(root, dir);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

// The folders whose tools never run, by real path: the repo's top folder and the current folder, for the folder the
// caller names and for the process's own current folder (a check may run in another checkout than the one it reads).
// A filesystem root never counts. A repo whose top folder is the home folder counts only when it is an onRails project
// (or the caller asks with includeHomeCheckout), so a git repo at ~ doesn't make ~/.local/bin the repo's for a folder
// that isn't a git repo yet. A repo that holds a HOME set inside it (a sandbox) still counts (stricter than toolPath).
// The current folder always counts, even at ~: a run from the home folder never starts its tools.
function roots(cwd, includeHomeCheckout) {
  const home = realDir(homedir()) ?? homedir();
  const project = (dir) => [".onrails.json", ".ai-dev-workflow.json"].some((name) => existsSync(join(dir, name)));
  // The same folder whatever the case on Windows, where a path's case doesn't matter (#274).
  const same = (a, b) => (process.platform === "win32" ? relative(a.toLowerCase(), b.toLowerCase()) : relative(a, b)) === "";
  return [...new Set([cwd, process.cwd()])].flatMap((path) => {
    const working = realDir(path);
    const top = realDir(repoRoot(working ?? path) ?? path);
    return [
      { dir: top && (includeHomeCheckout || same(top, working ?? "") || !same(home, top) || project(top)) ? top : null, label: "this repo" },
      { dir: working, label: "the current folder" },
    ].filter(({ dir }) => dir && dirname(dir) !== dir);
  });
}

// npx puts the current folder's node_modules/.bin and each ancestor's first on PATH.
const BIN = /(^|[\\/])node_modules[\\/]\.bin[\\/]*$/i;

// Why a PATH entry that holds the tool is skipped, or null to use it. The entry, its real path and the real path of
// the target are all checked, so a link in a trusted folder to a file in the repo or a node_modules/.bin is refused.
function skipped(entry, target, inside, allowDir) {
  if (!isAbsolute(entry)) return "in a relative PATH entry";
  const dir = realDir(entry);
  if (!dir) return "in an unreadable PATH entry";
  if ([entry, dir, dirname(target)].some((path) => BIN.test(path))) return "in a node_modules/.bin";
  // An entry inside the checkout is refused wherever it links: the next commit can repoint it (decision in #997).
  const root = inside.find((r) => within(resolve(entry), r.dir) || within(dir, r.dir) || within(target, r.dir));
  if (root) return `inside ${root.label}`;
  return allowDir && !(allowDir(dir) && allowDir(dirname(target))) ? "in a disallowed tool folder" : null;
}

// The real path of a file that can start, or null. A link in an otherwise trusted folder is judged by its target.
function runnable(file, win, native = false) {
  try {
    const target = native ? realpathSync.native(file) : realpathSync(file);
    if (!statSync(target).isFile()) return null;
    if (!win) accessSync(target, constants.X_OK);
    return target;
  } catch {
    return null; // A missing, broken or non-executable entry cannot launch.
  }
}

// ComSpec or SystemRoot only as a full path with a drive letter or a UNC prefix: a bare or relative one is looked up
// from the current folder, and a drive-less \cmd.exe from the current drive.
const full = (path) => (path && /^([A-Za-z]:[\\/]|\\\\)/.test(path) ? path : null);

/**
 * How a command starts, with no shell: { file, args, env, verbatim } or { why }. The full path on PATH (PATHEXT on
 * Windows), never from a relative entry, a node_modules/.bin or a folder inside the repo, because Windows looks a bare
 * name up first. A symlink target is checked by its real path, but the PATH entry itself is what starts: a launcher
 * that links to a multi-call binary (snap, busybox, a version-manager shim) dispatches on its own name. A Windows .cmd
 * shim starts only through cmd.exe, by its full path, with plain words. An optional allowDir also checks the real
 * PATH entry and the target's directory.
 * With matchPath, return { pathMismatch: true } when a bare command can reach a different executable first.
 */
export function commandFor(cmd, cmdArgs, { platform = process.platform, env = process.env, cwd = process.cwd(), includeHomeCheckout = false, allowDir, matchPath = false } = {}) {
  const win = platform === "win32";
  const inside = roots(cwd, includeHomeCheckout);
  const exts = win ? (env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter((ext) => /^\.(com|exe|bat|cmd)$/i.test(ext)) : [""];
  // Bare PATH lookup leaves symlink/.. for the filesystem to resolve and reads relative entries from cwd.
  const bare = (entry, ext) => {
    const dir = isAbsolute(entry) ? entry : `${cwd}${sep}${entry || "."}`;
    return runnable(`${dir}${sep}${cmd}${ext}`, win, true);
  };
  let first;
  if (matchPath && win && !Object.keys(env).some((key) => key.toLowerCase() === "nodefaultcurrentdirectoryinexepath")) {
    first = exts.map((ext) => bare(cwd, ext)).find(Boolean);
  }
  let found = null; // The PATH entry that starts: a launcher linked to a multi-call binary dispatches on its own name.
  let real = null; // Its real path, which is what was checked.
  let why = null;
  for (const entry of (env.PATH || env.Path || "").split(win ? ";" : ":")) {
    if (matchPath) first ??= exts.map((ext) => bare(entry, ext)).find(Boolean);
    if (!entry) continue;
    const file = exts.map((ext) => join(entry, cmd + ext)).find((path) => runnable(path, win));
    if (!file) continue;
    const target = runnable(file, win);
    const skip = skipped(entry, target, inside, allowDir);
    if (!skip) { found = file; real = target; break; }
    why ??= skip;
  }
  if (matchPath && (first || real) && first !== real) return { pathMismatch: true };
  if (!found) return { why: why ? `${cmd} found only ${why}, not run` : `${cmd} isn't on your PATH` };
  if (!win) return { file: found, args: cmdArgs, env };
  // A .cmd shim starts a bare `node`: this stops cmd.exe, and what it starts, looking in the current folder first.
  const winEnv = { ...env, NoDefaultCurrentDirectoryInExePath: "1" };
  if (!/\.(cmd|bat)$/i.test(found)) return { file: found, args: cmdArgs, env: winEnv };
  if (!cmdArgs.every((arg) => /^[\w.:=/@$+,-]+$/.test(arg))) return { why: `only plain words go to cmd.exe, not: ${cmdArgs.join(" ")}` };
  // cmd.exe expands %NAME% even inside quotes. /s drops the line's outer quotes, so a path with a space stays one word.
  if (found.includes("%")) return { why: `cmd.exe would expand the % in ${found}` };
  const cmdExe = full(env.ComSpec) || win32.join(full(env.SystemRoot) || "C:\\Windows", "System32", "cmd.exe");
  // /v:off: a ! in the path is never expanded, even where the registry turns delayed expansion on.
  return { file: cmdExe, args: ["/d", "/v:off", "/s", "/c", `""${found}" ${cmdArgs.join(" ")}"`], env: winEnv, verbatim: true };
}
