// A temporary checkout with a failing merge prerequisite. These probes never reach GitHub.
import assert from "node:assert/strict";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { execFileSync, spawnSync } from "./child.mjs";
import { copyGitHubTrust, put, safeEnv, tmp } from "./helpers.mjs";
import { REPO, SCRIPTS, SHA } from "./insights-land-fakes.mjs";

test("AC-2330-4: WHEN main is red THEN only its named repair at the exact head reaches merge checks", () => {
  const root = tmp("onrails-red-main-");
  const env = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const git = (...args) => execFileSync("git", args, { cwd: root, env });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-qm", "main");
  const second = join(root, "other");
  git("worktree", "add", "-q", "--detach", second);
  const scripts = join(root, SCRIPTS);
  cpSync(join(REPO, SCRIPTS), scripts, { recursive: true });
  put(scripts, "insights.mjs", "process.exitCode = 1;");
  put(scripts, "missing-records.mjs", "process.exitCode = 1;");
  // #2457: a red main halts merges only in the opt-in gate mode; audit, the default, is in merge.test.mjs.
  put(root, "docs/profile.toml", '[gates]\nmode = "gate"\n');
  const toml = ".agents/skills/writing-for-people/scripts/prose-toml.mjs";
  put(root, toml, readFileSync(join(REPO, toml), "utf8"));
  copyGitHubTrust(root);
  const merge = (pr, sha) => spawnSync(process.execPath,
    [join(scripts, "merge.mjs"), pr, "--repo", "acme/app", "--sha", sha], { cwd: root, env, encoding: "utf8" });
  const change = (...args) => execFileSync(process.execPath, [join(scripts, "main-status.mjs"), ...args], { cwd: second, env });
  put(root, ".git/onrails-main-red", "red\n");
  const blocked = merge("41", SHA);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /main is red/);
  change("red", "40", SHA);
  assert.match(merge("41", SHA).stdout, /main is red/);
  assert.match(merge("40", "a".repeat(40)).stdout, /main is red/);
  assert.match(merge("40", SHA).stdout, /missing-records.mjs --after-gate exited 1/);
  change("green");
  assert.match(merge("41", SHA).stdout, /missing-records.mjs --after-gate exited 1/);
});
