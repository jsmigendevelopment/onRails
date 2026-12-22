import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, symlinkSync } from "node:fs";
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

test("#4174: WHEN init makes .onrails under a umask that lets the group write THEN start accepts the folder", { skip: process.platform === "win32" }, async () => {
  const sys = fakeSys({ platform: process.platform });
  sys.git = realSys({ run: (cmd, args, options) => spawnSync(cmd, args, { ...options, env: safeEnv(), stdio: ["ignore", "pipe", "pipe"] }) }).git;
  git(sys.cwd, ["init", "-q"]);
  const umask = process.umask(0o002);
  try { assert.equal(init(sys.cwd, { home: sys.home, log: logger() }), 0); } finally { process.umask(umask); }
  assert.equal(statSync(join(sys.cwd, ".onrails")).mode & 0o777, 0o700);
  const started = await startDev(sys);
  assert.equal(started.code, 0, started.out);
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

const CRLF = INIT_IGNORE.replaceAll("\n", "\r\n");
// init's ignore committed as LF, then this clone's eol settings and attributes, then the working copy: git's own
// checkout of it when content is null, else these bytes written by hand (#1025).
function eolProject({ config = {}, attributes = null, content = null } = {}) {
  const sys = project();
  for (const [key, value] of Object.entries({ "core.autocrlf": "false", ...config })) git(sys.cwd, ["config", key, value]);
  if (attributes !== null) put(sys.cwd, ".gitattributes", attributes);
  if (content !== null) put(sys.cwd, IGNORE, content);
  else {
    rmSync(join(sys.cwd, IGNORE));
    git(sys.cwd, ["checkout", "--", IGNORE]);
  }
  return sys;
}

async function accepts(sys) {
  const started = await startDev(sys);
  assert.equal(started.code, 0, started.out);
  assert.equal((await run(sys, ["stop", "mine"])).code, 0);
}

test("AC-1025-1: WHEN core.autocrlf=true checks out init's ignore with CRLF THEN start accepts it, and the LF copy too", async () => {
  const sys = eolProject({ config: { "core.autocrlf": "true" } });
  assert.equal(read(sys.cwd, IGNORE), CRLF, "git itself wrote CRLF");
  await accepts(sys);
  await accepts(eolProject({ config: { "core.autocrlf": "true" }, content: INIT_IGNORE }));
});

test("AC-1025-1: WHEN an eol=crlf attribute checks it out THEN start accepts it; core.eol=crlf alone writes LF, also accepted", async () => {
  const attribute = eolProject({ attributes: "* text eol=crlf\n" });
  assert.equal(read(attribute.cwd, IGNORE), CRLF);
  await accepts(attribute);
  const eol = eolProject({ config: { "core.eol": "crlf" } });
  assert.equal(read(eol.cwd, IGNORE), INIT_IGNORE, "core.eol applies only to files git knows are text");
  await accepts(eol);
});

const lfSettings = {
  "core.autocrlf=false and no eol attribute": {},
  "core.autocrlf=input": { config: { "core.autocrlf": "input" } },
  "a text eol=lf attribute": { attributes: "* text eol=lf\n" },
};
for (const [name, settings] of Object.entries(lfSettings)) {
  test(`AC-1025-2: WHEN a CRLF copy is written by hand under ${name} THEN start refuses`, async () => refuses(eolProject({ ...settings, content: CRLF })));
}

const MARK = "filter-ran"; // the clean filter makes it, so a test sees whether checking ran the filter
const evil = { attributes: `${IGNORE} filter=evil\n`, config: { "core.autocrlf": "true", "filter.evil.clean": `touch ${MARK}; printf '/trust.local.json\\n'` } };
const crlfOn = { config: { "core.autocrlf": "true" } };
const attacks = {
  "1, a CRLF copy with core.autocrlf=false": { content: CRLF },
  "2, an extra CRLF rule with core.autocrlf=true": { ...crlfOn, content: `${CRLF}*\r\n` },
  "3, a clean filter that maps any content to init's": { ...evil, content: "*\n" },
  "4, a UTF-8 BOM": { ...crlfOn, content: `﻿${CRLF}` },
  "5, a lone CR": { ...crlfOn, content: "/trust.local.json\r" },
  "5, a trailing space": { ...crlfOn, content: "/trust.local.json \r\n" },
  "a filter attribute on the exact CRLF bytes": { ...evil, content: CRLF },
};
for (const [name, settings] of Object.entries(attacks)) {
  test(`AC-1025-3: WHEN attack ${name} is tried THEN start refuses and runs no filter`, async () => {
    const sys = eolProject(settings);
    await refuses(sys);
    assert.equal(existsSync(join(sys.cwd, MARK)), false);
  });
}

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

const EXCLUDE = ".git/info/exclude";
const OWN_LINES = ["/.onrails/procs.json", "/.onrails/procs.json.*", "/.onrails/logs/"];
const commitAll = (dir) => {
  git(dir, ["add", "-A"]);
  git(dir, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "work"]);
};
const trackedOnrails = (dir) => git(dir, ["ls-files", "--", ".onrails"]).split("\n").filter(Boolean);

test("AC-1017-3: start still works after a normal add -A and commit tracked nothing of the registry's", async () => {
  const sys = project({ freshInit: true });
  const first = await startDev(sys);
  assert.equal(first.code, 0, first.out);
  assert.equal(existsSync(join(sys.cwd, ".onrails/procs.json")), true);
  assert.equal(existsSync(join(sys.cwd, ".onrails/logs")), true);
  commitAll(sys.cwd);
  assert.deepEqual(trackedOnrails(sys.cwd), [IGNORE]);
  const second = await startDev(sys);
  assert.equal(second.code, 0, second.out);
  assert.equal((await run(sys, ["stop", "mine"])).code, 0);
});

test("AC-1017-3: the exclude file holds each registry line once after several starts", async () => {
  const sys = project({ freshInit: true });
  put(sys.cwd, EXCLUDE, "# mine\n*.swp"); // no trailing newline: the first line added must not join it
  for (let i = 0; i < 3; i++) assert.equal((await startDev(sys)).code, 0);
  const lines = read(sys.cwd, EXCLUDE).split("\n");
  assert.deepEqual(lines.slice(0, 2), ["# mine", "*.swp"]);
  for (const line of OWN_LINES) assert.equal(lines.filter((l) => l === line).length, 1, line);
  assert.equal(read(sys.cwd, IGNORE), INIT_IGNORE, "no tracked file is touched");
  assert.equal(git(sys.cwd, ["status", "--porcelain", "--", ".onrails"]), "");
  assert.equal((await run(sys, ["stop", "mine"])).code, 0);
});

test("AC-1017-3: a linked worktree writes the exclude file git names for the registry's checkout", async () => {
  const sys = project({ freshInit: true });
  const linked = join(tmp("procs-linked-"), "wt");
  git(sys.cwd, ["worktree", "add", "-q", "--detach", linked]);
  const main = sys.cwd;
  sys.cwd = linked;
  const started = await startDev(sys);
  assert.equal(started.code, 0, started.out);
  const lines = read(main, EXCLUDE).split("\n");
  for (const line of OWN_LINES) assert.equal(lines.filter((l) => l === line).length, 1, line);
  assert.equal(existsSync(join(linked, ".onrails/procs.json")), false, "the registry stays in the main checkout");
  assert.equal(existsSync(join(main, ".git/worktrees")), true);
  assert.equal(readdirSync(join(main, ".git/worktrees")).some((name) => existsSync(join(main, ".git/worktrees", name, "info/exclude"))), false);
  assert.equal((await run(sys, ["stop", "mine"])).code, 0);
});

test("AC-1017-3: an exclude file that can't be written is said once and start goes on", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const sys = project({ freshInit: true });
  chmodSync(join(sys.cwd, EXCLUDE), 0o444); // git can still read it; appending fails
  const written = [];
  const write = process.stderr.write;
  process.stderr.write = (text) => { written.push(String(text)); return true; };
  let started;
  try { started = await startDev(sys); } finally { process.stderr.write = write; }
  assert.equal(started.code, 0, started.out);
  assert.equal(written.filter((line) => /could not make git ignore its files/.test(line)).length, 1);
  assert.equal((await run(sys, ["stop", "mine"])).code, 0);
});
