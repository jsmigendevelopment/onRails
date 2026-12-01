import assert from "node:assert/strict";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../../.agents/skills/ask/scripts/preflight.mjs";
import { spawnSync } from "./child.mjs";
import { logger, put, read, safeEnv, tmp } from "./helpers.mjs";
import { fakePowerShell, fakeSys, HEALTHY } from "./preflight-fakes.mjs";

const skill = new URL("../../.agents/skills/back/", import.meta.url);
export const back = read(fileURLToPath(skill), "SKILL.md");
const [, command] = /node \.agents\/skills\/ask\/scripts\/preflight\.mjs ([^`]+)`/.exec(back);
const backFlags = command.split(" ");
export const links = { skip: process.platform === "win32" && "requires permission to create symlinks" };

/** Uses the host platform while supplying the ACL answers a Windows fixture needs. */
export function backSys(options) {
  return { ...fakeSys({ answers: HEALTHY, ...options }), platform: process.platform, winAcls: fakePowerShell() };
}

export function fixture() {
  const root = tmp("onrails-back-");
  const dir = join(root, "project");
  const home = join(root, "home");
  const env = safeEnv({ HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: "" });
  const git = (cwd, ...args) => {
    const result = spawnSync("git", args, { cwd, env, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const init = () => {
    put(dir, "docs/state.md", "# State\n");
    git(dir, "init", "--quiet", "--initial-branch=main");
    git(dir, "add", "docs/state.md");
    git(dir, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Fixture main");
  };
  mkdirSync(home);
  init();
  const run = async ({ flags = backFlags, system = {}, cwd = dir, bases = [root] } = {}) => {
    const npmWritePaths = () => ({ ok: true, out: JSON.stringify({ cache: join(root, "npm-cache"), logs: null }) });
    const sys = { ...backSys(), home, npmWritePaths, ...system };
    const log = logger();
    const code = await main([cwd, ...flags], { sys, log, bases });
    return { code, output: log.text(), calls: sys.calls };
  };
  return { root, dir, home, env, cache: join(home, ".onrails", "preflight"), git, init, run };
}

export async function seeded() {
  const example = fixture();
  assert.equal((await example.run()).code, 0);
  const [name] = readdirSync(example.cache);
  return { ...example, name, file: join(example.cache, name), record: read(example.cache, name) };
}
