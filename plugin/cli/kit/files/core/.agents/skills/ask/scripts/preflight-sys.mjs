// Preflight's system layer (#169): how it starts commands, finds them on PATH, stops them, and knows whether
// the person's own session has read this repo. preflight.mjs holds the probes and the output, preflight-layout.mjs
// which folders are the repo before the read (#182), and preflight-owner.mjs who may write a folder (#232, #246).
// The master copy is scripts/preflight-sys.mjs in the kit; sync-skills.mjs copies it next to each preflight.mjs.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { accessSync, closeSync, constants, existsSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { hostname } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { commandFor as trustedCommand } from "./command-for.mjs";
import { windowsIdentityGh } from "./preflight-gh-path.mjs";
import { othersCanWrite } from "./preflight-owner.mjs";
import { cleanProbeEnv, quietSpawn, quietSpawnSync } from "./preflight-spawn.mjs";

const NPM_CONFIG_PROBE = fileURLToPath(new URL("./preflight-npm-config.cjs", import.meta.url));

/** True for a regular file this process may start. On POSIX a file without its run bit is passed over, as the shell does. */
function runnable(file, win) {
  try {
    if (!statSync(file).isFile()) return false;
    if (!win) accessSync(file, constants.X_OK);
    return true;
  } catch {
    // Missing, unreadable or not runnable: the search goes on to the next PATH entry.
    return false;
  }
}

/** The file a command name starts, found on PATH (with PATHEXT on Windows), or undefined. Nothing is run. */
function onPath(cmd, platform, env) {
  const win = platform === "win32";
  const exts = win ? (env.PATHEXT || ".COM;.EXE;.BAT;.CMD").toLowerCase().split(";").filter((e) => /^\.(com|exe|bat|cmd)$/.test(e)) : [""];
  // A relative PATH entry (".", an empty one, or a bare name) is looked up from the current folder, which is the repo: skipped.
  return (env.PATH || env.Path || "").split(win ? ";" : ":").filter((dir) => dir && isAbsolute(dir))
    .flatMap((dir) => exts.map((ext) => join(dir, cmd + ext))).find((f) => runnable(f, win));
}

// No shell, ever: on Windows a shell joins the arguments into one unquoted cmd.exe line. So a command
// is found on PATH, and only a .cmd or .bat shim (npm, pnpm, yarn) goes to cmd.exe, with checked arguments:
// the same route as launch in the CLI's system.mjs.
function shimArg(cmd, arg) {
  if (/^[\w.:=/-]+$/.test(arg)) return arg;
  const path = cmd === "npm" && /^--(?:cache|logs-dir)=(.+)$/.exec(arg)?.[1];
  // Only npm's scratch paths can need quotes. Percent expansion is active even inside quotes.
  if (path && win32.isAbsolute(path) && !/["%\r\n]/.test(path)) return `"${arg}"`;
  throw new Error(`preflight passes only plain words to cmd.exe, not: ${arg}`);
}

/** How run starts a command, always with no shell: { file, args, verbatim? }, or null when it isn't on PATH. */
export function commandFor(cmd, args, { platform = process.platform, env = process.env, execPath = process.execPath } = {}) {
  if (cmd === "node") return { file: execPath, args };
  // Every platform starts a full path. Given a bare name, spawn searches PATH itself, relative and empty entries
  // included, and reads those from the folder the command runs in, which is the repo for the git probes.
  const found = isAbsolute(cmd) ? cmd : onPath(cmd, platform, env);
  if (!found) return null;
  if (platform !== "win32" || !/\.(bat|cmd)$/i.test(found)) return { file: found, args };
  const line = args.map((arg) => shimArg(cmd, arg)).join(" ");
  // cmd.exe /s drops the outer quotes, so a path with spaces stays one word. Node's own shell mode does the same.
  // A bare or relative ComSpec or SystemRoot is looked up from the current folder, so each counts only as a full path
  // with a drive letter or a UNC prefix, as in command-for.mjs (#240).
  const full = (path) => (path && /^([A-Za-z]:[\\/]|\\\\)/.test(path) ? path : null);
  const cmdExe = full(env.ComSpec) || win32.join(full(env.SystemRoot) || "C:\\Windows", "System32", "cmd.exe");
  // /v:off: a ! in the shim's path is never expanded, even where the registry turns delayed expansion on.
  return { file: cmdExe, args: ["/d", "/v:off", "/s", "/c", `""${found}" ${line}"`], verbatim: true };
}

/** The environment every command starts with. */
export function spawnEnv(platform, env, preload) {
  // COREPACK_ENV_FILE=0: corepack's shim never reads a repo's .corepack.env, which can name its registry and turn off its key check.
  const out = { ...cleanProbeEnv(env), COREPACK_ENV_FILE: "0" };
  if (preload) out.NODE_OPTIONS = `--require ${JSON.stringify(preload)}`;
  // A .cmd shim (pnpm, yarn) starts a bare `node`, and cmd.exe looks in the current folder first: the repo's node.cmd
  // or node.exe would run. This switch turns that search off for cmd.exe and the programs it starts.
  if (platform === "win32") out.NoDefaultCurrentDirectoryInExePath = "1";
  return out;
}

/** Stops a command and everything it started. On POSIX the command leads its own process group, so the group goes. */
function stopTree(child, platform, env) {
  if (platform === "win32") {
    const taskkill = join(env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
    quietSpawnSync(taskkill, ["/pid", String(child.pid), "/T", "/F"], { env: spawnEnv(platform, env), windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    // ESRCH: the group is already empty, which is the goal.
    if (error.code !== "ESRCH") child.kill("SIGKILL");
  }
}

/** Runs one command with a timeout. Resolves { ok, out }, or null when it isn't installed. Nothing it started outlives it. */
function runCommand(cmd, args, { cwd, timeout = 15000, config = [], env: extra = {} }, { platform, env, start, preload }) {
  // The command is looked up on the PATH it is given (#182), so a PATH without the repo's folders holds for the lookup too.
  const given = { ...env, ...extra };
  // Git settings from the command line outrank the repo's own .git/config.
  const how = commandFor(cmd, cmd === "git" ? [...config.flatMap((c) => ["-c", c]), ...args] : args, { platform, env: given });
  if (!how) return Promise.resolve(null);
  const win = platform === "win32";
  return new Promise((done) => {
    let out = "";
    let settled = false;
    const finish = (result) => { if (!settled) { settled = true; clearTimeout(timer); done(result); } };
    const child = quietSpawn(start, how.file, how.args, { cwd, env: spawnEnv(platform, given, preload), shell: false, windowsVerbatimArguments: how.verbatim,
      windowsHide: true, detached: !win, stdio: ["ignore", "pipe", preload ? "ignore" : "pipe"] });
    const timer = setTimeout(() => {
      // A version probe can start a self-install that outlives it: the whole tree goes, and the run ends now.
      stopTree(child, platform, env);
      finish({ ok: false, out: `${out.trim()}\nspawn ${cmd} ETIMEDOUT`.trim() });
    }, timeout);
    child.stdout?.on("data", (d) => { out += d; });
    child.stderr?.on("data", (d) => { out += d; });
    child.on("error", (error) => finish(error.code === "ENOENT" ? null : { ok: false, out: `${out.trim()}\n${error.message}`.trim() }));
    // Something it left running in the background goes too. Windows can't find a tree whose root has exited.
    child.on("exit", () => { if (!win) stopTree(child, platform, env); });
    child.on("close", (code) => finish({ ok: code === 0, out: out.trim() }));
  });
}

/** Returns bounded raw stdout and success, a PATH mismatch, or null on launch, timeout or overflow. */
export function runIdentityProbe(cmd, args, cwd, { platform, env, run = quietSpawnSync, fs }) {
  const probeEnv = {
    ...cleanProbeEnv(env), GH_DEBUG: "", GH_FORCE_TTY: "", GH_PROMPT_DISABLED: "1", NO_COLOR: "1",
  };
  let how;
  if (platform === "win32" && cmd === "gh") {
    const file = windowsIdentityGh(cwd, probeEnv, fs);
    if (!file) return { pathMismatch: true };
    how = { file, args, env: { ...probeEnv, NoDefaultCurrentDirectoryInExePath: "1" } };
  } else {
    how = trustedCommand(cmd, args, { platform, cwd, matchPath: cmd === "gh", env: probeEnv });
  }
  if (how.pathMismatch) return { pathMismatch: true };
  if (!how.file) return null;
  // Ignore stderr and discard even partial stdout when the read fails.
  const result = run(how.file, how.args, { cwd, env: how.env, stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000, killSignal: "SIGKILL", maxBuffer: 1 << 20, windowsHide: true, windowsVerbatimArguments: how.verbatim });
  return result.error || result.status === null ? null : { ok: result.status === 0, stdout: result.stdout };
}

/** The real session: commands with a timeout, a PATH lookup that runs nothing, and a round trip on 127.0.0.1. */
export function realSys({ platform = process.platform, env = process.env, start = spawn } = {}) {
  return {
    env, node: process.versions.node, hostname: hostname(), platform, now: () => Date.now(),
    has: (cmd, extra = {}) => Boolean(onPath(cmd, platform, { ...env, ...extra })),
    run: (cmd, args = [], opts = {}) => runCommand(cmd, args, opts, { platform, env, start }),
    // --version is a second stop before the writes if npm changes how it loads the config module.
    npmWritePaths: (args, opts) => runCommand("npm", [...args, "--version"], opts, { platform, env, start, preload: NPM_CONFIG_PROBE }),
    identity: (cmd, args, cwd) => runIdentityProbe(cmd, args, cwd, { platform, env }),
    loopback: () => new Promise((done) => {
      const server = createServer((socket) => socket.end());
      const finish = (ok, detail) => { clearTimeout(timer); server.close(); done({ ok, detail }); };
      const timer = setTimeout(() => finish(false, "no answer in 3 seconds"), 3000);
      const code = (error) => (/^E[A-Z0-9_]{2,30}$/.test(String(error.code)) ? error.code : "an error");
      server.on("error", (error) => finish(false, code(error)));
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        const client = connect(port, "127.0.0.1", () => { client.end(); finish(true, `127.0.0.1:${port}`); });
        client.on("error", (error) => finish(false, code(error)));
      });
    }),
  };
}

// The read marker (#169). docs/state.md can ship with a repo, so it can't say the person's session has read it.
// The marker lives in the repo's .git folder, which git clone never copies. It names that folder's path and
// its device and inode numbers, so a .git folder unpacked from an archive with a marker in it still reads as not read.
// A linked worktree is marked by itself (#182), in its own admin folder, naming its checkout folder and .git file too.
const MARKER = "onrails-read";

/** A small regular file's text, or "". */
function small(path) {
  return existsSync(path) && statSync(path).isFile() && statSync(path).size < 4096 ? readFileSync(path, "utf8") : "";
}
const same = (a, b) => existsSync(a) && existsSync(b) && realpathSync(a) === realpathSync(b);

/** What is at path, without following a symlink: "dir", "file", "link", "other", or null for nothing. */
function kindOf(path) {
  let entry;
  try {
    entry = lstatSync(path);
  } catch {
    // Nothing there, or a folder this process can't look in: as with existsSync, that counts as nothing.
    return null;
  }
  return entry.isSymbolicLink() ? "link" : entry.isDirectory() ? "dir" : entry.isFile() ? "file" : "other";
}

// A .git file can name any folder, and a .git symlink can point at any repo's .git. So a .git file counts only for
// a linked worktree git made: its admin folder sits in <shared .git>/worktrees/, that shared .git is a real folder
// named .git (not a symlink), and the admin folder names this .git file back.
/** A linked worktree's shared .git folder and its admin folder, as real paths ({ git, admin }), or null. */
function linkedGitDir(file) {
  const own = /^gitdir: (.+)$/m.exec(small(file))?.[1]?.trim();
  if (!own) return null;
  const admin = resolve(dirname(file), own);
  const back = small(join(admin, "gitdir")).trim();
  const common = small(join(admin, "commondir")).trim();
  if (!back || !common) return null;
  const shared = resolve(admin, common);
  if (basename(shared) !== ".git" || kindOf(shared) !== "dir") return null;
  const real = realpathSync(shared);
  const home = realpathSync(admin);
  return dirname(home) === join(real, "worktrees") && same(resolve(admin, back), file) ? { git: real, admin: home } : null;
}

/** For the .git entry in the real folder at: { git, admin }, admin only for a linked worktree; or null. A .git symlink never counts. */
function ownGitDir(at) {
  const dot = join(at, ".git");
  const kind = kindOf(dot);
  // at is a real path and dot is no symlink, so dot is its own real path.
  if (kind === "dir") return { git: dot };
  return kind === "file" ? linkedGitDir(dot) : null;
}

/**
 * The real folder that holds the first .git entry of any kind at or above dir, where git's own search stops, or null.
 * It stops at a folder another user can write or swap, and trusts nothing there: they could have put that .git (#232).
 * check is othersCanWrite's options, for a test's sys.
 */
export function repoTop(dir, check = {}) {
  if (!existsSync(dir)) return null;
  for (let at = realpathSync(dir); ; at = dirname(at)) {
    if (othersCanWrite(at, check)) return null;
    if (kindOf(join(at, ".git"))) return at;
    if (dirname(at) === at) return null;
  }
}

/** The repo's shared .git folder for dir, found without running git, or null. */
export function gitDir(dir) {
  const top = repoTop(dir);
  return (top && ownGitDir(top)?.git) ?? null;
}

// A mark another user could write, or a checkout they could swap, proves nothing (#232).
/** Why another user could write or swap the checkout in the real folder top, or the folder own's mark goes in, or null. */
const markProblem = (top, own) => othersCanWrite(top) ?? othersCanWrite(own.admin ?? own.git);

// A deleted worktree's admin folder stays until `git worktree prune`, still naming the old path. A folder made at
// that path right after the delete can get the old inode number back (ext4 hands it out again at once), so a
// worktree's mark also names what a new folder can't share (#182): its .git file's inode and change time, which
// no unpacker or copy can set, and the checkout folder's birth time where the platform reports one.
/** The marker file for the checkout in the real folder top, and the text it must hold: { file, text }, or null. */
function marker(top) {
  const own = ownGitDir(top);
  if (!own) return null;
  const at = own.admin ?? own.git;
  if (markProblem(top, own)) return null;
  const stat = (path) => statSync(path, { bigint: true });
  const id = (path, ...more) => { const { dev, ino } = stat(path); return [`${path}\n${dev}:${ino}`, ...more].join(":"); };
  const dot = join(top, ".git");
  const ids = own.admin ? [id(at), id(top, born(top)), id(dot, stat(dot).ctimeNs)] : [id(at)];
  return { file: join(at, MARKER), text: `onrails read ${createHash("sha256").update(ids.join("\n")).digest("hex").slice(0, 24)}\n` };
}

/** A folder's birth time in nanoseconds, or 0 where the platform reports none (Node then gives 0, or the change time). */
function born(path) {
  const { birthtimeNs, ctimeNs } = statSync(path, { bigint: true });
  return birthtimeNs === ctimeNs ? 0n : birthtimeNs;
}

/** True when the person's own session marked this checkout read on this machine. */
export function isRead(dir) {
  const top = repoTop(dir);
  const mark = top && marker(top);
  return Boolean(mark) && small(mark.file) === mark.text;
}

/** Why --mark-read refuses dir's own checkout: another user could write or swap it, or its git folder. Else null. */
export function markRefusal(dir) {
  const top = existsSync(dir) ? realpathSync(dir) : null;
  const own = top && ownGitDir(top);
  return own ? markProblem(top, own) : null;
}

/** Writes the marker for the checkout whose .git is next to dir, never one above it. Returns the folder it marked, or null. */
export function markRead(dir, { atomic = false } = {}) {
  const top = existsSync(dir) ? realpathSync(dir) : null;
  const mark = top && marker(top);
  if (!mark) return null;
  if (!atomic) writeFileSync(mark.file, mark.text);
  else {
    // /back may replace a marker link, but must never write through it.
    const temp = `${mark.file}-${randomBytes(16).toString("hex")}`;
    const fd = openSync(temp, "wx", 0o600);
    try {
      try { writeFileSync(fd, mark.text); } finally { closeSync(fd); }
      renameSync(temp, mark.file);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }
  return top;
}
