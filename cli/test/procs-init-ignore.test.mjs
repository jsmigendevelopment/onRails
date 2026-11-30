import assert from "node:assert/strict";
import { existsSync, mkdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { init } from "../src/init.mjs";
import { main } from "../src/procs.mjs";
import { realSys } from "../src/procs-sys.mjs";
import { spawnSync } from "./child.mjs";
import { logger, put, read, safeEnv, tmp } from "./helpers.mjs";
import { fakeSys, repoAt, run, STALE, startDev } from "./procs-fake.mjs";

const IGNORE = ".onrails/.gitignore";
const INIT_IGNORE = "/trust.local.json\n";

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, env: safeEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function commitFixture(dir, paths) {
  git(dir, ["add", "-f", "--", ...paths]);
  const tree = git(dir, ["write-tree"]);
  const who = "Fixture <fixture@example.test> 1700000000 +0000";
  put(dir, ".git/fixture-commit", `tree ${tree}\nauthor ${who}\ncommitter ${who}\n\nRegistry fixture\n`);
  const id = git(dir, ["hash-object", "-w", "-t", "commit", ".git/fixture-commit"]);
  git(dir, ["update-ref", "HEAD", id]);
}

function project({ path = IGNORE, content = INIT_IGNORE, freshInit = false, link = false, extra = false } = {}) {
  const sys = fakeSys({ platform: process.platform });
  sys.git = realSys({ run: (cmd, args, options) => spawnSync(cmd, args, { ...options, env: safeEnv(), stdio: ["ignore", "pipe", "pipe"] }) }).git;
  const dir = sys.cwd;
  git(dir, ["init", "-q"]);
  mkdirSync(join(dir, path.split("/")[0]), { mode: 0o700 });
  if (freshInit) assert.equal(init(dir, { home: sys.home, log: logger() }), 0);
  else if (link) {
    put(dir, "target", INIT_IGNORE);
    symlinkSync("../target", join(dir, path));
  } else put(dir, path, content);
  if (extra) put(dir, ".onrails/extra", "extra\n");
  commitFixture(dir, extra ? [path, ".onrails/extra"] : [path]);
  return sys;
}

async function refuses(sys, reason = /git tracks files/) {
  const result = await startDev(sys);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, reason);
  assert.deepEqual(sys.calls, []);
  assert.equal(existsSync(join(sys.cwd, ".onrails/procs.json")), false);
}

test("AC-1017-1: start accepts the exact committed and on-disk ignore from init", async () => {
  const sys = project({ freshInit: true });
  assert.equal(read(sys.cwd, IGNORE), INIT_IGNORE);
  const started = await startDev(sys);
  assert.equal(started.code, 0, started.out);
  assert.match(started.out, /^p[0-9a-f]{4} · pid \d+/);
  assert.equal(existsSync(join(sys.cwd, ".onrails/procs.json")), true);
  assert.equal(read(sys.cwd, IGNORE), INIT_IGNORE, "starting must preserve the tracked bytes");
  assert.equal((await run(sys, ["stop", "mine"])).code, 0);
});

const cases = {
  "another tracked file": () => project({ extra: true }),
  "an extra ignore line": () => project({ content: INIT_IGNORE + "extra\n" }),
  "no trailing newline": () => project({ content: INIT_IGNORE.trimEnd() }),
  "the kit checkout's wildcard ignore": () => project({ content: "*\n" }),
  "a gitignore symlink pointing to the right bytes": () => project({ link: true }),
  "a directory named .gitignore": () => project({ path: `${IGNORE}/entry` }),
  "an uppercase .GITIGNORE": () => project({ path: ".onrails/.GITIGNORE" }),
  "a mixed-case .Onrails directory": () => project({ path: ".Onrails/.gitignore" }),
  "the right blob and a changed working copy": () => {
    const sys = project();
    put(sys.cwd, IGNORE, INIT_IGNORE + "extra\n");
    return sys;
  },
  "a changed committed blob and the right staged and working bytes": () => {
    const sys = project({ content: INIT_IGNORE + "extra\n" });
    put(sys.cwd, IGNORE, INIT_IGNORE);
    git(sys.cwd, ["add", "-f", "--", IGNORE]);
    return sys;
  },
  "a committed and staged blob missing its newline and the right working bytes": () => {
    const sys = project({ content: INIT_IGNORE.trimEnd() });
    put(sys.cwd, IGNORE, INIT_IGNORE);
    return sys;
  },
  "the right committed and working bytes and a different staged blob": () => {
    const sys = project();
    put(sys.cwd, IGNORE, "extra\n");
    git(sys.cwd, ["add", "-f", "--", IGNORE]);
    put(sys.cwd, IGNORE, INIT_IGNORE);
    return sys;
  },
  "an executable index entry": () => {
    const sys = project();
    git(sys.cwd, ["update-index", "--chmod=+x", "--", IGNORE]);
    return sys;
  },
  "a gitlink at .onrails": () => {
    const sys = project();
    const head = git(sys.cwd, ["rev-parse", "HEAD"]);
    git(sys.cwd, ["update-index", "--force-remove", "--", IGNORE]);
    git(sys.cwd, ["update-index", "--add", "--cacheinfo", `160000,${head},.onrails`]);
    return sys;
  },
  "an extra committed file staged for removal": () => {
    const sys = project({ extra: true });
    git(sys.cwd, ["rm", "-q", "--cached", "--", ".onrails/extra"]);
    return sys;
  },
  "a symlink in the working copy only": () => {
    const sys = project();
    renameSync(join(sys.cwd, IGNORE), join(sys.cwd, "target"));
    symlinkSync("../target", join(sys.cwd, IGNORE));
    return sys;
  },
  "a directory in the working copy only": () => {
    const sys = project();
    rmSync(join(sys.cwd, IGNORE));
    mkdirSync(join(sys.cwd, IGNORE));
    return sys;
  },
};

for (const [name, fixture] of Object.entries(cases)) {
  const skip = process.platform === "win32" && name.includes("symlink");
  test(`start refuses ${name}`, { skip }, async () => refuses(fixture()));
}

test("start refuses when Git can't verify the index, HEAD, or blob", async () => {
  const corrupt = project();
  put(corrupt.cwd, ".git/index", "corrupt\n");
  await refuses(corrupt, /git ls-files failed/);
  for (const command of ["ls-files", "diff-index", "cat-file"]) {
    const sys = project();
    const readGit = sys.git;
    sys.git = (dir, args, opts) => args.includes(command) ? null : readGit(dir, args, opts);
    await refuses(sys, /git ls-files failed|git tracks files/);
  }
});

test("AC-1017-2: session-start and guard agree on the init ignore and a changed copy", async () => {
  const { cwd, git: readGit } = project();
  const sys = repoAt(cwd, { platform: process.platform, stdin: JSON.stringify({ tool_name: "Bash", tool_input: { command: "pnpm dev" } }) });
  sys.git = readGit;
  const guard = async () => {
    const errors = [];
    assert.equal(await main(["guard"], { sys, err: (message) => errors.push(message) }), 2);
    return errors.join("\n");
  };

  assert.match((await run(sys, ["session-start"])).out, new RegExp(STALE.id));
  assert.match(await guard(), /procs\.mjs start --why.*-- pnpm dev/);
  put(cwd, IGNORE, INIT_IGNORE + "extra\n");
  assert.doesNotMatch((await run(sys, ["session-start"])).out, new RegExp(STALE.id));
  const blocked = await guard();
  assert.match(blocked, /git tracks files/);
  assert.doesNotMatch(blocked, /procs\.mjs start/);
  assert.deepEqual(sys.calls, []);
});
