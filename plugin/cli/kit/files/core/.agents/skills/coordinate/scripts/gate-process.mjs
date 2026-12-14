import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

export const STEP_MS = 15 * 60_000;

/** Give Git and the checks a minimal environment without caller credentials or overrides. */
export function gateEnv(dir, { checks = false } = {}) {
  const env = {
    PATH: (process.env.PATH ?? "/usr/bin:/bin").split(delimiter).filter(isAbsolute).join(delimiter),
    LC_ALL: "C", CI: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0", npm_config_ignore_scripts: "true", npm_config_update_notifier: "false",
    NODE_DISABLE_COMPILE_CACHE: "1",
  };
  if (checks) {
    // The checks get a private empty HOME instead; tests that write their own git config must see it.
    delete env.GIT_CONFIG_GLOBAL;
  }
  if (!dir) return env;
  const local = (name) => {
    const path = join(dir, name);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return path;
  };
  const home = local("home"), tmp = local("tmp"), cache = local("cache");
  return {
    ...env, HOME: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, GH_CONFIG_DIR: home,
    XDG_CACHE_HOME: cache, npm_config_cache: cache, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
  };
}

/** Stream command output to stderr, optionally handing stdout lines to a consumer. */
export function runCommand(file, args, { cwd, env, abort, onLine, fd, timeout = STEP_MS }) {
  abort?.throwIfAborted();
  return new Promise((done) => {
    const child = spawn(file, args, {
      cwd, env, detached: true, stdio: ["ignore", onLine ? "pipe" : 2, 2, ...(fd === undefined ? [] : [fd])],
    });
    let problem;
    const stop = () => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") problem ??= error.message;
      }
    };
    const timer = setTimeout(() => {
      problem = "timed out";
      stop();
    }, timeout);
    abort?.addEventListener("abort", stop, { once: true });
    if (onLine) createInterface({ input: child.stdout }).on("line", onLine);
    child.once("error", (error) => { problem = error.message; });
    child.once("exit", stop);
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      abort?.removeEventListener("abort", stop);
      done({ code, problem: problem ?? (code === 0 ? "" : signal ?? `exit ${code}`) });
    });
  });
}

// #2055: the test step as `nobody` also drops every capability, and no-new-privs keeps a setuid program from taking
// root back.
const DROP = ["--no-new-privs", "--bounding-set=-all", "--inh-caps=-all"];

/** The `nobody` user's { uid, gid } from `passwd`, or null when it has none or it is root. */
function nobody(passwd) {
  let text;
  try {
    text = readFileSync(passwd, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const [, , uid, gid] = text.split("\n").find((line) => line.startsWith("nobody:"))?.split(":") ?? [];
  const user = { uid: Number(uid), gid: Number(gid) };
  return /^\d+$/.test(uid ?? "") && /^\d+$/.test(gid ?? "") && user.uid > 0 && user.gid > 0 ? user : null;
}

/** Whether `user` (with no other groups) can search every folder above `path` and has `bits` (4 read, 1 search) on it. */
export function reaches(path, user, bits) {
  const allows = (at, want) => {
    const info = statSync(at);
    const shift = info.uid === user.uid ? 6 : info.gid === user.gid ? 3 : 0;
    return ((info.mode >> shift) & want) === want;
  };
  const real = realpathSync(path);
  for (let dir = dirname(real); ; dir = dirname(dir)) {
    if (!allows(dir, 1)) return false;
    if (dir === dirname(dir)) break;
  }
  return allows(real, bits);
}

/** The node the gate's steps start: the first on the gate's PATH, or null. */
function pathNode() {
  for (const dir of gateEnv().PATH.split(delimiter)) {
    const file = join(dir, "node");
    const info = statSync(file, { throwIfNoEntry: false });
    if (info?.isFile() && info.mode & 0o111) return file;
  }
  return null;
}

/** Why `user` can't run the tests from `run` with `reporter` and the gate's node, naming the path, or "" when it can. */
function unreachable(run, reporter, user) {
  if (!reaches(dirname(run), user, 1)) return `nobody can't reach the run folder's parent ${dirname(run)}`;
  if (!reaches(reporter, user, 4)) return `nobody can't read the gate's test reporter ${reporter}`;
  const node = pathNode();
  if (!node) return "no node on the gate's PATH";
  return reaches(dirname(node), user, 1) && reaches(node, user, 5) ? "" : `nobody can't run node ${node}`;
}

/**
 * #2055: how the gate runs its test step, as { label, wrap, owner, plain }. Not root: as today, unwrapped. Root: as
 * `nobody` (`owner` is then the user the checkout is lent to); else as plain root, with `plain` set so the verdict
 * says so. No middle tier: root without capabilities is still uid 0, which owns root's files and takes a test's
 * root-only branch, so it neither fails what a non-root runner fails nor passes what one passes (#2060 review).
 * Tests pass `uid`, `passwd` and `setpriv` in place of the machine's own.
 */
export async function testUser(run, reporter, abort, { uid = process.getuid(), passwd = "/etc/passwd", setpriv = "setpriv" } = {}) {
  if (uid !== 0) return { label: null, wrap: [] };
  const user = nobody(passwd);
  let why = user ? unreachable(run, reporter, user) : "no nobody user";
  if (!why) {
    const wrap = [setpriv, `--reuid=${user.uid}`, `--regid=${user.gid}`, "--clear-groups", ...DROP, "--"];
    const tried = await runCommand(wrap[0], [...wrap.slice(1), "node", "--version"], {
      cwd: "/", env: gateEnv(), abort, timeout: 30_000, onLine() {},
    });
    if (!tried.problem) return { label: `nobody (uid ${user.uid})`, wrap, owner: user };
    why = `setpriv can't switch to nobody (${tried.problem})`;
  }
  return { label: `root (${why})`, wrap: [], plain: true };
}
