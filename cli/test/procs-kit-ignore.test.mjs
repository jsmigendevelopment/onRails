import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { realSys } from "../src/procs-sys.mjs";
import { spawnSync } from "./child.mjs";
import { put, safeEnv } from "./helpers.mjs";
import { fakeSys, run, startDev } from "./procs-fake.mjs";

// The kit repo's own checkout must pass the registry's trust check, or rule 15 blocks every background process (#1598).
const KIT = fileURLToPath(new URL("../..", import.meta.url));
const SHAPE = [".gitignore", ".onrails/.gitignore"];

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, env: safeEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

// A fresh checkout holding the kit's tracked ignore files, read from the repo's index rather than copied as literals.
function kitShaped({ extra = false } = {}) {
  const sys = fakeSys({ platform: process.platform });
  sys.git = realSys({ run: (cmd, args, options) => spawnSync(cmd, args, { ...options, env: safeEnv(), stdio: ["ignore", "pipe", "pipe"] }) }).git;
  const dir = sys.cwd;
  git(dir, ["init", "-q"]);
  mkdirSync(join(dir, ".onrails"), { mode: 0o700 });
  const shape = SHAPE.filter((path) => git(KIT, ["ls-files", "--", path]) !== "");
  for (const path of shape) put(dir, path, git(KIT, ["show", `:${path}`]));
  if (extra) put(dir, ".onrails/extra", "extra\n");
  git(dir, ["add", "-f", "--", ...shape, ...(extra ? [".onrails/extra"] : [])]);
  git(dir, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "Kit-shaped fixture"]);
  return sys;
}

async function startsClean(sys) {
  const started = await startDev(sys);
  assert.equal(started.code, 0, started.out);
  assert.match(started.out, /^p[0-9a-f]{4} · pid \d+/);
  assert.equal(git(sys.cwd, ["status", "--porcelain", "--untracked-files=all", "--ignored=no"]), "", "the registry's files must stay out of git status");
  assert.equal((await run(sys, ["stop", "mine"])).code, 0);
}

test("AC-1598-1: start runs the command in a fresh checkout shaped like the kit repo", async () => {
  await startsClean(kitShaped());
});

test("AC-1598-2: another tracked file under .onrails is still refused in a kit-shaped checkout", async () => {
  await startsClean(kitShaped());
  const sys = kitShaped({ extra: true });
  const result = await startDev(sys);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /git tracks files/);
  assert.deepEqual(sys.calls, []);
});
