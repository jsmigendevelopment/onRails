import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const GATHER = fileURLToPath(new URL("../../.agents/skills/retro/scripts/retro-gather.mjs", import.meta.url));
const WRITER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/insights.mjs", import.meta.url));
const WINDOW = ["--since", "1d", "--now", "2026-11-29T00:00:00Z"];
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

/** Test Git calls must stay in their fixtures even when a hook started the runner. */
export function retroEnv(extra, options) {
  const env = safeEnv(extra, options);
  for (const name of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/i.test(name)) delete env[name];
  }
  return env;
}

/** A file-only origin, a seed to publish from, and a checkout for running the CLI. */
export function remoteFixture(branch = "main") {
  const root = tmp("onrails-retro-origin-");
  const origin = join(root, "origin.git");
  const seed = join(root, "seed");
  const dir = join(root, "checkout");
  const settings = { ...GIT_ENV, HOME: tmp("onrails-retro-home-"), GIT_ALLOW_PROTOCOL: "file" };
  const env = retroEnv(settings);
  const gitIn = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (cwd, at, subject) => execFileSync("git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "--allow-empty", "-m", subject],
    { cwd, env: retroEnv({ ...settings, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }), stdio: ["ignore", "pipe", "pipe"] });
  gitIn(root, "init", "--quiet", "-b", branch, seed);
  commit(seed, "2026-11-27T09:00:00Z", "base");
  gitIn(root, "clone", "--quiet", "--bare", seed, origin);
  gitIn(root, "clone", "--quiet", origin, dir);
  const publish = () => gitIn(origin, "fetch", "--quiet", seed, `HEAD:refs/heads/${branch}`);
  const runGatherFrom = (cwd, inherited, ...args) => spawnSync(process.execPath, [GATHER, "--scope", "run", ...WINDOW, ...args],
    { cwd, encoding: "utf8", timeout: 15000, env: { ...env, ...inherited }, stdio: ["ignore", "pipe", "pipe"] });
  const runGather = (...args) => runGatherFrom(dir, {}, ...args);
  const writeRecord = (at, ...args) => execFileSync(process.execPath, [WRITER, "write", ...args],
    { cwd: dir, env: retroEnv({ ...settings, ONRAILS_NOW: at }), stdio: ["ignore", "pipe", "pipe"] });
  return { dir, seed, gitIn, publish, runGather, runGatherFrom, commit, writeRecord };
}
