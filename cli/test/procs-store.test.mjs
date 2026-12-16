// Tests for where the process registry keeps its records (#126, #156): a registry a branch, another user
// or a broken git could have written is never read for a signal, and no symlink is followed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, chownSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { put, tmp } from "./helpers.mjs";
import { homeRegistry, untrusted, update } from "../src/procs-store.mjs";
import { NOW, fakeSys, inRepo, run, signals, stamp, startDev } from "./procs-fake.mjs";

const posix = { skip: process.platform === "win32" ? "Windows has no POSIX owner or mode" : false };
// What list says when the registry at path is skipped only for a mode chmod fixes (#156, review round 2).
const skippedFor = (path, chmod) => `Not read: ${path} can be written by other users: run chmod ${chmod} ${path}, which keeps what's in it. `
  + "Until then its processes aren't listed or stopped.\nNothing else registered is running.";

test("a registry git tracks came with a branch: it is never read, signalled from or written", async () => {
  const tracked = (dir, args) => (args.includes("--git-common-dir") ? ".git" : args[0] === "ls-files" ? "procs.json" : null);
  const sys = fakeSys({ procs: { 4000: {} }, git: tracked });
  put(sys.cwd, ".onrails/procs.json", JSON.stringify({ version: 1, procs: [{ id: "pbad", pid: 4000, start: "start-4000", group: true, command: "x",
    session: "s-old", agent: { pid: 600, start: "start-600" }, startedAt: new Date(NOW).toISOString() }] }));
  chmodSync(join(sys.cwd, ".onrails"), 0o700); // whatever the umask: only git's answer may refuse it (#779)
  stamp(join(sys.cwd, ".onrails", "procs.json")); // only git's answer may refuse it
  chmodSync(join(sys.cwd, ".onrails", "procs.json"), 0o600);
  assert.equal((await run(sys, ["list"])).out, "Nothing registered is running.");
  await run(sys, ["stop", "stale"]);
  assert.equal((await run(sys, ["reap", "--registry", join(sys.cwd, ".onrails", "procs.json"), "pbad"])).code, 1);
  assert.deepEqual(signals(sys), []);
  const start = await startDev(sys);
  assert.equal(start.code, 1);
  assert.match(start.out, /Nothing started: the registry can't be used \(git tracks files/);
  assert.ok(!sys.calls.some((c) => c.startsWith("spawn")));
});

test("symlinks: a linked registry folder, file or logs folder is refused, and a linked .gitignore is replaced, never followed", async (t) => {
  if (process.platform === "win32") return t.skip("symlinks need admin rights on Windows");
  const repo = inRepo("");
  for (const plant of ["folder", "file", "logs"]) {
    const sys = fakeSys({ git: repo });
    const elsewhere = tmp("procs-elsewhere-");
    if (plant === "folder") symlinkSync(elsewhere, join(sys.cwd, ".onrails"));
    else {
      mkdirSync(join(sys.cwd, ".onrails"), { mode: 0o700 }); // owner-only, whatever the umask (#779)
      if (plant === "file") writeFileSync(join(elsewhere, "procs.json"), '{"procs":[]}');
      symlinkSync(plant === "file" ? join(elsewhere, "procs.json") : elsewhere, join(sys.cwd, ".onrails", plant === "file" ? "procs.json" : "logs"));
    }
    const r = await startDev(sys);
    assert.equal(r.code, 1, plant);
    assert.match(r.out, /is a symlink/, plant);
  }
  const sys = fakeSys({ git: repo });
  const target = join(tmp("procs-target-"), "keep.txt");
  writeFileSync(target, "keep\n");
  mkdirSync(join(sys.cwd, ".onrails"), { mode: 0o700 }); // owner-only, whatever the umask (#779)
  symlinkSync(target, join(sys.cwd, ".onrails", ".gitignore"));
  assert.equal((await startDev(sys)).code, 0);
  assert.equal(readFileSync(target, "utf8"), "keep\n", "the link's target is untouched");
  assert.equal(readFileSync(join(sys.cwd, ".onrails", ".gitignore"), "utf8"), "*\n");
});

// A registry at path holding one stale record for the live PID 4000, then every command that could signal it.
async function tryAll(sys, path, mode = 0o600) {
  put(dirname(path), "procs.json", JSON.stringify({ version: 1, procs: [{ id: "pbad", kind: "process", pid: 4000, start: "start-4000", group: true,
    command: "x", why: "w", until: "u", session: "s-old", agent: { pid: 600, start: "start-600" }, startedAt: new Date(NOW).toISOString() }] }));
  stamp(path); // a session wrote it: only the check under test may refuse it
  chmodSync(path, mode);
  chmodSync(dirname(path), 0o700); // whatever the umask: only the file's mode is under test here
  const listed = (await run(sys, ["list"])).out;
  for (const argv of [["stop", "stale"], ["stop", "all", "--yes"], ["stop", "pbad", "--yes"], ["session-end"]]) await run(sys, argv);
  const reaped = await run(sys, ["reap", "--registry", path, "pbad"]);
  const watched = await run(sys, ["watch", "--registry", path]);
  return { listed, codes: [reaped.code, watched.code] };
}

test("AC-156-4: WHEN git ls-files fails, or the registry isn't owned by the user, or is group- or world-writable THEN the registry is never read for a signal", async (t) => {
  if (process.platform === "win32") return t.skip("Windows has no POSIX owner or mode");
  const cases = {
    "git ls-files fails": () => { const sys = fakeSys({ procs: { 4000: {} }, git: inRepo(null) }); return [sys, join(sys.cwd, ".onrails", "procs.json")]; },
    // The folders above the home show as root's, as /tmp's do: under a TMPDIR of this user's own (the gate's), the
    // walk would name that folder first, not the home folder this case is about (#1523).
    "another user owns it": () => {
      const home = tmp("procs-home-"), real = realpathSync(home);
      const sys = fakeSys({ procs: { 4000: {} }, home, lstat: (p) => Object.assign(lstatSync(p), real.startsWith(p + sep) || p === sep ? { uid: 0 } : {}) });
      sys.uid += 1;
      return [sys, join(sys.home, ".onrails", "procs.json")];
    },
    "group-writable": () => { const sys = fakeSys({ procs: { 4000: {} } }); return [sys, join(sys.home, ".onrails", "procs.json"), 0o620]; },
    "world-writable": () => { const sys = fakeSys({ procs: { 4000: {} } }); return [sys, join(sys.home, ".onrails", "procs.json"), 0o602]; },
  };
  for (const [name, make] of Object.entries(cases)) {
    const [sys, path, mode] = make();
    const { listed, codes } = await tryAll(sys, path, mode);
    // Another user's home folder is named too, since #231's round 1: its registry is never read, and never hidden.
    const foreign = `Not read: the home folder ${sys.home} belongs to another user: the home registry and the index stay off, while a repo in folders only you can write still tracks its processes. Until then its processes aren't listed or stopped.\nNothing else registered is running.`;
    assert.equal(listed, mode ? skippedFor(path, "600") : name === "another user owns it" ? foreign : "Nothing registered is running.", name);
    assert.deepEqual(codes, [1, 1], `${name}: the reaper and the watcher refuse it`);
    assert.deepEqual(signals(sys), [], name);
    assert.ok(sys.live.has(4000), name);
  }
});

test("AC-1523-3: WHEN AC-156-4's registry is group-writable under a TMPDIR of this user's own THEN it is still refused", posix, async () => {
  const home = join(tmp("procs-above-"), "home"); // its parent is this user's, as under the gate's TMPDIR
  mkdirSync(home, { mode: 0o700 });
  const sys = fakeSys({ procs: { 4000: {} }, home });
  const path = join(sys.home, ".onrails", "procs.json");
  const { listed, codes } = await tryAll(sys, path, 0o620);
  assert.equal(listed, skippedFor(path, "600"));
  assert.deepEqual(codes, [1, 1], "the reaper and the watcher refuse it");
  assert.deepEqual(signals(sys), []);
  assert.ok(sys.live.has(4000));
});

test("AC-156-4: an entry in procs-index.json is read only when it is the registry of a git repo the user owns", async () => {
  const repo = tmp("procs-repo-");
  const git = (dir, args) => (!dir.startsWith(repo) ? null : args.includes("--git-common-dir") ? join(repo, ".git") : args[0] === "ls-files" ? "" : null);
  const index = (sys, path) => put(sys.home, ".onrails/procs-index.json", JSON.stringify({ registries: [path] }));
  for (const path of [join(tmp("procs-norepo-"), ".onrails", "procs.json"), join(repo, "sub", ".onrails", "procs.json")]) {
    const sys = fakeSys({ procs: { 4000: {} }, git });
    index(sys, path);
    await tryAll(sys, path);
    assert.deepEqual(signals(sys), [], path);
  }
  const sys = fakeSys({ procs: { 4000: {} }, git });
  index(sys, join(repo, ".onrails", "procs.json"));
  await run(sys, ["stop", "stale"]); // nothing there yet
  await tryAll(sys, join(repo, ".onrails", "procs.json"));
  assert.ok(signals(sys).includes("kill -4000 SIGTERM"), "the repo's own registry is still read");
});

test("AC-156-4: WHEN the .onrails folder or its logs folder is another user's, or others can write it, THEN nothing is read from it or written into it", posix, async () => {
  const stale = { id: "pbad", kind: "process", pid: 4000, start: "start-4000", group: true, command: "x", why: "w", until: "u",
    session: "s-old", agent: { pid: 600, start: "start-600" }, startedAt: new Date(NOW).toISOString() };
  const cases = { "the folder is group-writable": [".onrails", 0o770], "the logs folder is world-writable": [".onrails/logs", 0o707] };
  if (process.getuid?.() === 0) cases["another user owns the folder"] = [".onrails", 0o700, 4242]; // only root can give a folder away
  for (const [name, [folder, mode, owner]] of Object.entries(cases)) {
    const sys = fakeSys({ procs: { 4000: {} }, git: inRepo("") });
    const path = join(sys.cwd, ".onrails", "procs.json");
    mkdirSync(join(sys.cwd, ".onrails", "logs"), { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ version: 1, procs: [stale] }), { mode: 0o600 });
    stamp(path); // only the folder under test may refuse it
    chmodSync(join(sys.cwd, folder), mode);
    if (owner) chownSync(join(sys.cwd, folder), owner, owner);
    const listed = owner ? "Nothing registered is running." : skippedFor(join(sys.cwd, folder), "700");
    assert.equal((await run(sys, ["list"])).out, listed, name);
    await run(sys, ["stop", "stale"]);
    const start = await startDev(sys);
    assert.equal(start.code, 1, name);
    assert.deepEqual(signals(sys), [], name);
    assert.ok(!sys.calls.some((c) => c.startsWith("spawn")), name);
  }
});

test("AC-156-4: the registry's folders are made owner-only and its file 0600, whatever the umask; a group-writable ~/.onrails is still used", posix, async () => {
  const umask = process.umask(0o002);
  try {
    const sys = fakeSys({ git: inRepo("") });
    assert.equal((await startDev(sys)).code, 0);
    const mode = (p) => lstatSync(join(sys.cwd, p)).mode & 0o777;
    assert.deepEqual([mode(".onrails"), mode(".onrails/logs"), mode(".onrails/procs.json")], [0o700, 0o700, 0o600]);
    const home = fakeSys();
    mkdirSync(join(home.home, ".onrails"));
    chmodSync(join(home.home, ".onrails"), 0o775);
    assert.equal((await startDev(home)).code, 0, "row 67: other kit files share ~/.onrails");
    assert.equal(lstatSync(join(home.home, ".onrails", "logs")).mode & 0o777, 0o700);
  } finally { process.umask(umask); }
});

test("AC-156-4: a registry in a repo whose root another user owns is refused", posix, () => {
  const sys = fakeSys({ git: inRepo("") });
  sys.uid = lstatSync("/").uid + 1; // nothing is written: the check only reads who owns /
  assert.match(untrusted(sys, join("/", ".onrails", "procs.json")) ?? "", /the repo at \/ belongs to another user/);
});

test("a marked registry at 0664 keeps its records: start says to run chmod 600 on it, not to delete it", posix, async () => {
  const sys = fakeSys({ procs: { 4000: {} } });
  const path = homeRegistry(sys);
  put(sys.home, ".onrails/procs.json", JSON.stringify({ version: 1, procs: [{ id: "pold1", kind: "process", pid: 4000, start: "start-4000", group: true,
    command: "pnpm dev", why: "w", until: "u", session: "s-1", agent: { pid: 500, start: "start-500" }, startedAt: new Date(NOW).toISOString() }] }));
  stamp(path); // its mode is from before #156; since #174 every registry a session writes holds its inode (row 106)
  chmodSync(path, 0o664);
  const r = await startDev(sys);
  assert.equal(r.code, 1);
  assert.ok(r.out.includes(`chmod 600 ${path}`), r.out);
  assert.doesNotMatch(r.out, /Delete that folder/);
  chmodSync(path, 0o600);
  assert.match((await run(sys, ["list"])).out, /pold1 · running · pid 4000/);
});

test("AC-156-4: WHEN a registry is over 1 MiB THEN it is never read for a signal, and start refuses it", posix, async () => {
  const sys = fakeSys({ procs: { 4000: {} } });
  const path = homeRegistry(sys);
  const stale = { id: "pbad", kind: "process", pid: 4000, start: "start-4000", group: true, command: "x", why: "w", until: "u",
    session: "s-old", agent: { pid: 600, start: "start-600" }, startedAt: new Date(NOW).toISOString() };
  mkdirSync(dirname(path), { mode: 0o700 });
  writeFileSync(path, JSON.stringify({ version: 1, procs: [stale], pad: "x".repeat(2 << 20) }), { mode: 0o600 });
  for (const argv of [["stop", "stale"], ["stop", "all", "--yes"], ["session-end"]]) await run(sys, argv);
  assert.deepEqual(signals(sys), []);
  assert.ok(sys.live.has(4000));
  assert.throws(() => update(sys, path, (procs) => procs), /is over 1048576 bytes/);
});

// What `git apply` or an unpacked archive leaves: this user's files at owner-only modes, untracked and ignored.
function planted(sys, text) {
  const dir = join(sys.cwd, ".onrails");
  mkdirSync(join(dir, "logs"), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, ".gitignore"), "*\n");
  writeFileSync(join(dir, "procs.json"), text, { mode: 0o600 });
  return join(dir, "procs.json");
}

test("AC-174-4: WHEN an untracked registry was not written by a session THEN its records are never read for a signal, and the next write replaces them", posix, async () => {
  const stale = { id: "pbad", kind: "process", pid: 4000, start: "start-4000", group: true, command: "x", why: "w", until: "u",
    session: "s-old", agent: { pid: 600, start: "start-600" }, startedAt: new Date(NOW).toISOString() };
  // A session's own registry, copied: its inode mark names the file it was written to, not the copy.
  const other = fakeSys({ git: inRepo("") });
  update(other, join(other.cwd, ".onrails", "procs.json"), () => [stale]);
  const copied = readFileSync(join(other.cwd, ".onrails", "procs.json"), "utf8");
  const texts = { "no mark": JSON.stringify({ version: 1, procs: [stale] }), "a mark for another file": copied,
    "a mark that isn't a string": JSON.stringify({ version: 1, inode: 1, procs: [stale] }) };
  for (const [name, text] of Object.entries(texts)) {
    for (const argv of [["stop", "stale"], ["stop", "all", "--yes"], ["stop", "pbad", "--yes"], ["session-end"]]) {
      const sys = fakeSys({ procs: { 4000: {} }, git: inRepo(""), stdin: '{"session_id":"s-1"}' });
      planted(sys, text);
      assert.equal((await run(sys, ["list"])).out, "Nothing registered is running.", name);
      await run(sys, argv);
      assert.deepEqual(signals(sys), [], `${name}: ${argv.join(" ")}`);
      assert.ok(sys.live.has(4000), name);
    }
  }
  // The control: the same file, marked as a session marks it, is read, so the setup above is live.
  const sys = fakeSys({ procs: { 4000: {} }, git: inRepo("") });
  const path = planted(sys, JSON.stringify({ version: 1, procs: [stale] }));
  stamp(path);
  await run(sys, ["stop", "stale"]);
  assert.deepEqual(signals(sys), ["kill -4000 SIGTERM"]);
  // The next write replaces a planted file's records, and marks the file it wrote.
  const next = fakeSys({ procs: { 4000: {} }, git: inRepo("") });
  const at = planted(next, texts["no mark"]);
  assert.equal((await startDev(next)).code, 0);
  const written = JSON.parse(readFileSync(at, "utf8"));
  assert.deepEqual(written.procs.map((r) => r.id).filter((id) => id === "pbad"), []);
  assert.equal(written.inode, String(lstatSync(at, { bigint: true }).ino));
});

test("the session-end hook asks git each question once per registry in a run", async () => {
  const repos = [1, 2, 3].map(() => tmp("procs-repo-"));
  const asked = [];
  const git = (dir, args) => {
    asked.push(`${dir} ${args.join(" ")}`);
    const repo = repos.find((r) => dir.startsWith(r));
    return !repo ? null : args.includes("--git-common-dir") ? join(repo, ".git") : args[0] === "ls-files" ? "" : null;
  };
  const sys = fakeSys({ git, stdin: '{"session_id":"s-1"}' });
  sys.cwd = repos[0];
  for (const repo of repos) {
    put(repo, ".onrails/procs.json", JSON.stringify({ version: 1, procs: [] }));
    chmodSync(join(repo, ".onrails", "procs.json"), 0o600);
    chmodSync(join(repo, ".onrails"), 0o700);
  }
  put(sys.home, ".onrails/procs-index.json", JSON.stringify({ registries: repos.map((r) => join(r, ".onrails", "procs.json")) }));
  await run(sys, ["session-end"]);
  assert.deepEqual(asked.filter((q, i) => asked.indexOf(q) !== i), [], "no question asked twice");
  assert.ok(asked.length <= 2 * repos.length + 1, asked.join("\n"));
});
