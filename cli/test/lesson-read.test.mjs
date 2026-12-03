// Tests for the lesson scanner's safe reads (#1363): a pipe swapped in never hangs the scan, and inode 0 never proves
// the same file. Every fixture is a made-up folder in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { basename, join } from "node:path";
import { spawnSync } from "./child.mjs";
import { reader } from "../src/lesson-read.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const fs = createRequire(import.meta.url)("node:fs");
const READ = new URL("../src/lesson-read.mjs", import.meta.url).href;
const unixPipes = { skip: process.platform === "win32" ? "Windows has no named pipe at a file path" : false };

// Runs build with fs[name] replaced by wrap(real), and puts it back after.
function withFs(name, wrap, build) {
  const real = fs[name];
  fs[name] = wrap(real);
  syncBuiltinESMExports();
  try {
    return build();
  } finally {
    fs[name] = real;
    syncBuiltinESMExports();
  }
}

// In a child, so a blocked open can only time out: reads sub/a.txt under the root, and swaps the folder sub for a link
// to a folder holding a pipe named a.txt just after the lstat check.
const SWAP_TO_PIPE = `
import { createRequire, syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
const fs = createRequire(import.meta.url)("node:fs");
const [read, root] = process.argv.slice(1);
const { reader } = await import(read);
const named = join(fs.realpathSync(root), "sub/a.txt");
const lstat = fs.lstatSync;
let swapped = false;
fs.lstatSync = (path, ...rest) => {
  const info = lstat(path, ...rest);
  if (!swapped && path === named) {
    swapped = true;
    fs.renameSync(join(root, "sub"), join(root, "sub-old"));
    fs.symlinkSync(join(root, "pipes"), join(root, "sub"));
  }
  return info;
};
syncBuiltinESMExports();
const text = reader(root).text("sub/a.txt");
process.stdout.write(JSON.stringify({ swapped, text }));
`;

test("AC-1363-1: WHEN the path resolves to a FIFO at open time THEN the scan reads nothing from it, doesn't hang, and finishes", unixPipes, () => {
  const root = tmp("onrails-fifo-");
  put(root, "sub/a.txt", "plain words\n");
  fs.mkdirSync(join(root, "pipes"));
  const made = spawnSync("mkfifo", [join(root, "pipes/a.txt")], { encoding: "utf8", env: safeEnv() });
  assert.equal(made.status, 0, made.stderr);
  const started = Date.now();
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", SWAP_TO_PIPE, READ, root],
    { encoding: "utf8", env: safeEnv({}), timeout: 10000 });
  assert.equal(r.error?.code, undefined, "the read finished instead of hanging on the pipe");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { swapped: true, text: "" });
  assert.ok(Date.now() - started < 10000, "finished fast");
});

// Without /proc, with the inode the given side(s) report replaced by 0, as some file systems report for every file.
function zeroInode(sides, build) {
  const noProc = (readlink) => (path, ...rest) => {
    if (String(path).startsWith("/proc/self/fd/")) throw Object.assign(new Error("no /proc"), { code: "ENOENT" });
    return readlink(path, ...rest);
  };
  const zero = (stat) => (target, options, ...rest) => {
    const info = stat(target, options, ...rest);
    if (options?.bigint) info.ino = 0n;
    return info;
  };
  const named = sides.includes("named") ? (b) => withFs("statSync", zero, b) : (b) => b();
  const open = sides.includes("open") ? (b) => withFs("fstatSync", zero, b) : (b) => b();
  return withFs("readlinkSync", noProc, () => named(() => open(build)));
}

test("AC-1363-2: WHEN the fd check has no /proc and either inode is 0 THEN nothing is read", () => {
  const root = tmp("onrails-ino-");
  put(root, "docs/a.txt", "plain words\n");
  const home = tmp("onrails-home-");
  put(home, ".onrails/profile.toml", "[me]\nname = \"Ines Corvo\"\n");
  // Both sides 0 passed on main; one side 0 never matched there, and stays refused.
  for (const sides of [["named", "open"], ["named"], ["open"]]) {
    assert.equal(zeroInode(sides, () => reader(root).text("docs/a.txt")), "", sides.join("+"));
    assert.equal(zeroInode(sides, () => reader(home, { home }).text(".onrails/profile.toml")), "", `home: ${sides.join("+")}`);
  }
  // Without /proc and with real inodes, the file is still read.
  assert.equal(zeroInode([], () => reader(root).text("docs/a.txt")), "plain words\n");
});

test("AC-1363-3: WHEN the file is an ordinary regular file THEN it is read as on main", () => {
  const root = tmp("onrails-plain-");
  const big = "x".repeat(1024 * 1024 + 1);
  put(root, "docs/a.txt", "plain words\n");
  put(root, "docs/empty.txt", "");
  put(root, "docs/max.txt", big.slice(1));
  put(root, "docs/big.txt", big);
  put(root, "docs/nul.txt", "a\0b");
  const read = reader(root);
  assert.equal(read.text("docs/a.txt"), "plain words\n");
  assert.equal(read.text("docs/empty.txt"), "");
  assert.equal(read.text("docs/max.txt"), big.slice(1), "a file of exactly the cap is read");
  assert.equal(read.text("docs/big.txt"), "", "a file past the cap gives nothing");
  assert.equal(read.text("docs/nul.txt"), "", "a NUL byte gives nothing");
});

// Swaps docs/a.txt for another regular file (a new inode) just after the type check, as a link or a rename could
// between the check and the open (#1351).
test("AC-1351-1: WHEN the checked file's device and inode differ from the opened file's THEN nothing is read", () => {
  const home = tmp("onrails-swap-");
  put(home, ".onrails/profile.toml", "[me]\nname = \"Ines Corvo\"\n");
  put(home, ".onrails/other.toml", "[me]\nname = \"Tomas Lehto\"\n");
  const named = join(fs.realpathSync(home), ".onrails/profile.toml");
  let swapped = false;
  const swap = (lstat) => (path, ...rest) => {
    const info = lstat(path, ...rest);
    if (!swapped && path === named) {
      swapped = true;
      fs.renameSync(join(home, ".onrails/other.toml"), named);
    }
    return info;
  };
  const text = withFs("lstatSync", swap, () => reader(home, { home }).text(".onrails/profile.toml"));
  assert.equal(swapped, true, "the file was swapped between the check and the open");
  assert.equal(text, "", "the swapped-in file is not read");
  // The same file, unswapped, is still read.
  assert.equal(reader(home, { home }).text(".onrails/profile.toml"), "[me]\nname = \"Tomas Lehto\"\n");
});

// The short name Windows gives a path, or null when the volume makes none. Verbatim, so cmd sees the quotes as typed.
function shortName(path) {
  const r = spawnSync("cmd", ["/d", "/c", `for %I in ("${path}") do @echo %~sI`],
    { encoding: "utf8", env: safeEnv(), windowsVerbatimArguments: true });
  const short = r.status === 0 ? r.stdout.trim() : "";
  return short && short.toLowerCase() !== path.toLowerCase() ? short : null;
}

const windowsOnly = { skip: process.platform === "win32" ? false : "8.3 short names exist only on Windows" };

test("AC-1351-2: WHEN the profile path resolves through a Windows short name THEN the protected-name check sees the long name", windowsOnly, (t) => {
  const home = tmp("onrails-short-");
  put(home, "plain.folder/profile.toml", "plain words\n");
  put(home, "my.env.folder/profile.toml", "SECRET=1\n");
  const base = fs.realpathSync.native(home);
  const [plain, guarded] = [shortName(join(base, "plain.folder")), shortName(join(base, "my.env.folder"))];
  if (!plain || !guarded) return t.skip("this volume makes no 8.3 short names");
  // The control: a harmless folder reads through its own short name, so the lookup really found a path.
  assert.equal(reader(home, { home }).text(`${basename(plain)}/profile.toml`), "plain words\n", "read through the short name");
  assert.equal(reader(home, { home }).text(`${basename(guarded)}/profile.toml`), "", "the protected folder's short name");
});

// The same check on any system: the operating system's own resolver (realpathSync.native) is stubbed to turn a
// short folder name into its long one, as Windows does.
test("AC-1351-2 (any system): WHEN the native resolver gives the long name of a short one THEN the protected-name check sees it", () => {
  const home = tmp("onrails-short-");
  put(home, "MYENV~1.FOL/profile.toml", "SECRET=1\n");
  put(home, "my.env.folder/profile.toml", "SECRET=1\n");
  const native = fs.realpathSync.native;
  fs.realpathSync.native = (path, ...rest) => native(String(path).replace("MYENV~1.FOL", "my.env.folder"), ...rest);
  try {
    assert.equal(reader(home, { home }).text("MYENV~1.FOL/profile.toml"), "");
  } finally {
    fs.realpathSync.native = native;
  }
  assert.equal(reader(home, { home }).text("MYENV~1.FOL/profile.toml"), "SECRET=1\n", "the real short-named folder reads");
});

// Without /proc (macOS, Windows), with the folder on the checked path swapped for a link just after the resolver
// returns it, before the checked stat and the open (#1351 review). The name is resolved again after the open and judged.
function swapAfterResolve(root, folder, target, build) {
  const named = join(fs.realpathSync(root), folder, "profile.toml");
  let swapped = false;
  const swap = (native) => (path, ...rest) => {
    const real = native(path, ...rest);
    if (!swapped && real === named) {
      swapped = true;
      fs.renameSync(join(root, folder), join(root, `${folder}-old`));
      fs.symlinkSync(target, join(root, folder));
    }
    return real;
  };
  const native = fs.realpathSync.native;
  fs.realpathSync.native = swap(native);
  try {
    const noProc = (readlink) => (path, ...rest) => {
      if (String(path).startsWith("/proc/self/fd/")) throw Object.assign(new Error("no /proc"), { code: "ENOENT" });
      return readlink(path, ...rest);
    };
    return { text: withFs("readlinkSync", noProc, build), swapped };
  } finally {
    fs.realpathSync.native = native;
  }
}

const folderLinks = { skip: process.platform === "win32" ? "a folder link needs extra rights on Windows" : false };

test("#1351 review: WHEN there is no /proc and a folder is swapped for a link after the resolve THEN nothing is read", folderLinks, () => {
  const home = tmp("onrails-resolve-");
  put(home, ".onrails/profile.toml", "plain words\n");
  put(home, ".env.d/profile.toml", "SECRET=1\n");
  const r = swapAfterResolve(home, ".onrails", join(home, ".env.d"), () => reader(home, { home }).text(".onrails/profile.toml"));
  assert.deepEqual(r, { text: "", swapped: true }, "home reader");
  const root = tmp("onrails-resolve-");
  const outside = tmp("onrails-outside-");
  put(root, "sub/profile.toml", "plain words\n");
  put(outside, "profile.toml", "OUTSIDE\n");
  const p = swapAfterResolve(root, "sub", outside, () => reader(root).text("sub/profile.toml"));
  assert.deepEqual(p, { text: "", swapped: true }, "project reader");
});

const linuxProc = { skip: fs.existsSync("/proc/self/fd") ? false : "needs /proc" };

test("#1351 fence: the project reader reads a file saved over the checked one, and an inode-0 file with /proc, as on main", linuxProc, () => {
  const root = tmp("onrails-fence-");
  put(root, "docs/a.txt", "OLD\n");
  put(root, "docs/new.txt", "NEW\n");
  const named = join(fs.realpathSync(root), "docs/a.txt");
  let saved = false;
  const save = (lstat) => (path, ...rest) => {
    const info = lstat(path, ...rest);
    if (!saved && path === named) {
      saved = true;
      fs.renameSync(join(root, "docs/new.txt"), named);
    }
    return info;
  };
  assert.equal(withFs("lstatSync", save, () => reader(root).text("docs/a.txt")), "NEW\n", "an editor's atomic save");
  assert.equal(saved, true);
  const zero = (stat) => (target, options, ...rest) => {
    const info = stat(target, options, ...rest);
    if (options?.bigint) info.ino = 0n;
    return info;
  };
  const read = () => withFs("statSync", zero, () => withFs("fstatSync", zero, () => reader(root).text("docs/a.txt")));
  assert.equal(read(), "NEW\n", "inode 0 with /proc");
});

// A hard link isn't a symbolic link, and its open file and checked path are one inode, so only the link count shows it
// (#1464). readSync is watched, so "reads nothing" means no byte was read, not only an empty answer.
test("AC-1464-1: WHEN a file in ~/.onrails is a hard link to a protected file THEN the home-profile read refuses it and reads nothing", () => {
  const home = tmp("onrails-hardlink-");
  put(home, ".env.d/secrets.toml", "SECRET=1\n");
  put(home, ".onrails/plain.toml", "[me]\nname = \"Ines Corvo\"\n");
  fs.linkSync(join(home, ".env.d/secrets.toml"), join(home, ".onrails/profile.toml"));
  let reads = 0;
  const count = (readSync) => (...args) => { reads += 1; return readSync(...args); };
  const text = withFs("readSync", count, () => reader(home, { home }).text(".onrails/profile.toml"));
  assert.deepEqual({ text, reads }, { text: "", reads: 0 }, "the hard-linked secret is refused before any read");
  // A file with one link is still read, as before.
  const plain = withFs("readSync", count, () => reader(home, { home }).text(".onrails/plain.toml"));
  assert.equal(plain, "[me]\nname = \"Ines Corvo\"\n");
  assert.ok(reads > 0, "the single-link file was read");
});
