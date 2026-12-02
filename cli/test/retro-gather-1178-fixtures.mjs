import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

export const SKILL = fileURLToPath(new URL("../../.agents/skills/retro/", import.meta.url));
export const BEFORE = "2026-11-27T23:00:00Z";
export const START = "2026-11-28T00:00:00Z";
export const IN = "2026-11-28T12:00:00Z";
export const END = "2026-11-29T00:00:00Z";
export const AFTER = "2026-11-29T01:00:00Z";
const WINDOW = ["--since", START, "--until", END, "--now", END];
const PROCESS_LIMIT = 15_000;

// Keep setup and the gatherer inside their fixtures even when the shell points Git elsewhere.
function fixtureEnv(extra, options) {
  const shell = Object.entries(safeEnv({}, options)).filter(([name]) => !/^GIT_/i.test(name));
  return { ...Object.fromEntries(shell), ...extra };
}

/** Runs Git in the isolated fixture checkout. */
export function git(dir, args, at) {
  return execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
    cwd: dir, encoding: "utf8", timeout: PROCESS_LIMIT, stdio: ["ignore", "pipe", "pipe"],
    env: fixtureEnv({
      GIT_CONFIG_GLOBAL: join(dir, "unused-git-config"), GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at,
    }),
  }).trim();
}

/** Creates an isolated checkout with main as the initial branch. */
export function repo() {
  const dir = tmp("onrails retro repo ");
  git(dir, ["init", "-q", "-b", "main"]);
  return dir;
}

/** Adds a fixture commit with a fixed date and returns its SHA. */
export function commit(dir, at, subject) {
  git(dir, ["commit", "-q", "--allow-empty", "-m", subject], at);
  return git(dir, ["rev-parse", "--verify", "HEAD", "--"]);
}

/** Runs the retro CLI for the fixed window and returns its output. */
export function run(dir, args = [], { cwd = dir, bins = [], env = {} } = {}) {
  // Redirect as a caller can from the shell, including on runners where Node cannot write to socket-backed pipes.
  const output = tmp("onrails retro output ");
  const [stdout, stderr] = ["stdout", "stderr"].map((name) => join(output, name));
  const fds = [openSync(stdout, "w"), openSync(stderr, "w")];
  try {
    const result = spawnSync(process.execPath, [join(SKILL, "scripts/retro-gather.mjs"), "--scope", "window", ...WINDOW, "--dir", dir, ...args], {
      cwd, timeout: PROCESS_LIMIT, stdio: ["ignore", ...fds], env: fixtureEnv(env, { bins }),
    });
    const err = readFileSync(stderr, "utf8");
    assert.ifError(result.error);
    assert.equal(result.status, 0, err);
    return { stdout: readFileSync(stdout, "utf8"), stderr: err };
  } finally {
    for (const fd of fds) closeSync(fd);
  }
}

export const json = (dir, args = [], options) => JSON.parse(run(dir, [...args, "--json"], options).stdout);
export const shas = (report) => report.commits.map(({ sha }) => sha);
