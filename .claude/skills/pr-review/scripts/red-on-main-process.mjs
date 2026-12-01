import { spawn } from "node:child_process";
import { join } from "node:path";

const RUN_MS = 300_000;
const MAX_OUTPUT = 64 * 1024 * 1024;
// A command the head's tests start gets no tokens, and no git variable that could point it at another repo.
const UNSAFE_ENV = /TOKEN|SECRET|PASSWORD|API_KEY|^GIT_|^GH_|^GITHUB_/i;

export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !UNSAFE_ENV.test(name)));

let running = null; // the run in progress, so a signal can stop it

/** Stops a child and everything it started: the child leads its own process group. */
function killTree(child) {
  try {
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error; // already gone
  }
}

/**
 * Runs node with `args` in `cwd` and resolves with its output and exit code (null when it never started or was killed).
 * It runs with a HOME inside the worktree's folder, so what it runs writes nothing of the reviewer's.
 */
export function runNode(cwd, args, home) {
  // Run from inside another test run (a reviewer's own `npm test`), node would report in the parent's format, so drop
  // its context and the colour switches that change the report.
  const env = {
    ...cleanEnv(), npm_config_ignore_scripts: "true", NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined,
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"), XDG_DATA_HOME: join(home, ".local"),
  };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    running = child;
    const chunks = { out: "", err: "" };
    let note = "";
    const keep = (name) => (chunk) => {
      if (chunks[name].length < MAX_OUTPUT) chunks[name] += chunk;
    };
    child.stdout.setEncoding("utf8").on("data", keep("out"));
    child.stderr.setEncoding("utf8").on("data", keep("err"));
    const timer = setTimeout(() => {
      note = `# Error: timed out after ${RUN_MS / 1000}s`;
      killTree(child);
    }, RUN_MS);
    const done = (code) => {
      clearTimeout(timer);
      if (running === child) running = null;
      resolve({ code, stdout: chunks.out, output: `${chunks.out}\n${chunks.err}\n${note}` });
    };
    child.on("error", (error) => {
      note = `# Error: ${error.message}`;
      done(null);
    });
    child.on("close", done);
  });
}

/** Stops the current runner and its subprocesses. */
export function stopRunning() {
  if (running) killTree(running);
}
