import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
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
    delete env.GIT_CONFIG_NOSYSTEM;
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
