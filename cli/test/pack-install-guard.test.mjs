// #751: `pnpm install` in the kit's own copy of the TanStack Start pack stops before any install script, so the
// pack's lefthook can't write a git hook into the kit repo (#707). Everywhere else the guard is silent and exits 0,
// so no fresh install fails because of it. The guard only looks for a `.git` and a file, so these tests use bare
// temp folders, with no git, no pnpm and no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp, put } from "./helpers.mjs";

const KIT = fileURLToPath(new URL("../..", import.meta.url));
const PACK = join(KIT, "stacks", "tanstack-start");
const GUARD = join(PACK, "scripts", "guard-kit-install.mjs");
const pack = () => JSON.parse(readFileSync(join(PACK, "package.json"), "utf8"));

// Runs the guard the way pnpm does: node, with the folder being installed as the working folder.
function guard(cwd) {
  const res = spawnSync(process.execPath, [GUARD], { cwd, env: safeEnv(), encoding: "utf8" });
  return { status: res.status, out: `${res.stdout}${res.stderr}` };
}

// A bare `.git` folder is all the guard looks for. `worktree` makes it a file, as in a git worktree.
function repo(dir, { worktree = false } = {}) {
  if (worktree) put(dir, ".git", "gitdir: /elsewhere/.git/worktrees/x\n");
  else mkdirSync(join(dir, ".git"), { recursive: true });
  return dir;
}

// The kit repo's layout as far as the guard sees it: a git root with scripts/sync-skills.mjs and the pack folder.
function kit({ worktree = false, syncSkills = true } = {}) {
  const root = repo(tmp("onrails-guard-kit-"), { worktree });
  if (syncSkills) put(root, "scripts/sync-skills.mjs", "// the kit's skill sync\n");
  const packDir = join(root, "stacks", "tanstack-start");
  mkdirSync(packDir, { recursive: true });
  return { root, packDir };
}

const SAFE = { status: 0, out: "" };

test("AC-751-1: WHEN the guard runs in stacks/tanstack-start of a git repo with scripts/sync-skills.mjs at its root THEN it exits 1 with one line naming --ignore-scripts and a copy outside the repo", () => {
  for (const worktree of [false, true]) {
    const { status, out } = guard(kit({ worktree }).packDir);
    assert.equal(status, 1, `worktree ${worktree}`);
    assert.equal(out.trimEnd().split("\n").length, 1, `one line: ${out}`);
    assert.match(out, /--ignore-scripts/);
    assert.match(out, /copy outside the repo/);
  }
});

test("AC-751-1: WHEN the guard runs in the kit repo's real pack folder THEN it stops there too", { skip: existsSync(join(KIT, ".git")) ? false : "this copy of the kit has no .git" }, () => {
  const { status, out } = guard(PACK);
  assert.equal(status, 1);
  assert.match(out, /--ignore-scripts/);
});

test("AC-751-2: WHEN it runs at the root of its own git repo, in no git repo at all, or in apps/web of a monorepo THEN it exits 0 and prints nothing", () => {
  assert.deepEqual(guard(repo(tmp("onrails-guard-app-"))), SAFE, "a fresh app: the root of its own repo");
  assert.deepEqual(guard(tmp("onrails-guard-nogit-")), SAFE, "no git repo at all");
  const mono = repo(tmp("onrails-guard-mono-"));
  put(mono, "apps/web/package.json", "{}\n");
  assert.deepEqual(guard(join(mono, "apps", "web")), SAFE, "apps/web of a monorepo");
});

test("AC-751-2: WHEN the folder is stacks/tanstack-start but the repo is not the kit, or is the kit's other folders THEN it exits 0 and prints nothing", () => {
  assert.deepEqual(guard(kit({ syncSkills: false }).packDir), SAFE, "no scripts/sync-skills.mjs at the root");
  const other = kit();
  const monorepoPack = join(other.root, "stacks", "monorepo-expo");
  mkdirSync(monorepoPack, { recursive: true });
  assert.deepEqual(guard(monorepoPack), SAFE, "another pack of the kit");
  assert.deepEqual(guard(other.root), SAFE, "the kit's own root");
});

test("AC-751-3: WHEN the pack's package.json is read THEN preinstall runs the guard, which is a file of the pack, and no prepare or postinstall was added", () => {
  const { scripts } = pack();
  assert.equal(scripts.preinstall, "node scripts/guard-kit-install.mjs");
  assert.ok(existsSync(GUARD), "the guard file is in the pack");
  for (const name of ["prepare", "postinstall", "install"]) assert.equal(scripts[name], undefined, `no ${name} script`);
});

// The pack's preinstall command, run as pnpm runs it in a folder that holds a copy of the pack's package.json and guard.
function runPreinstall(dir) {
  assert.ok(existsSync(GUARD), "the pack has the guard file");
  assert.equal(typeof pack().scripts.preinstall, "string", "the pack has a preinstall script");
  mkdirSync(join(dir, "scripts"), { recursive: true });
  writeFileSync(join(dir, "package.json"), readFileSync(join(PACK, "package.json")));
  copyFileSync(GUARD, join(dir, "scripts", "guard-kit-install.mjs"));
  const [command, ...args] = pack().scripts.preinstall.split(" ");
  assert.equal(command, "node");
  const res = spawnSync(process.execPath, args, { cwd: dir, env: safeEnv(), encoding: "utf8" });
  return { status: res.status, out: `${res.stdout}${res.stderr}` };
}

test("AC-751-7: WHEN the pack's preinstall runs in a fresh app, a pnpm monorepo or a copy of the pack THEN it is silent and exits 0", () => {
  assert.deepEqual(runPreinstall(repo(tmp("onrails-guard-app-"))), SAFE, "a fresh app");

  const mono = repo(tmp("onrails-guard-mono-"));
  put(mono, "pnpm-workspace.yaml", "packages:\n  - apps/*\n");
  assert.deepEqual(runPreinstall(join(mono, "apps", "web")), SAFE, "apps/web of a pnpm monorepo");
  assert.deepEqual(runPreinstall(mono), SAFE, "the monorepo's root");

  const outside = tmp("onrails-guard-copy-");
  assert.deepEqual(runPreinstall(join(outside, "stacks", "tanstack-start")), SAFE, "a copy outside any repo, same folder names");
  const insideOwnRepo = repo(tmp("onrails-guard-copy-"));
  assert.deepEqual(runPreinstall(join(insideOwnRepo, "stacks", "tanstack-start")), SAFE, "a copy inside a repo that is not the kit");
  const insideKitShape = kit();
  assert.equal(runPreinstall(insideKitShape.packDir).status, 1, "the same copy inside the kit repo is the one place it stops");
});
