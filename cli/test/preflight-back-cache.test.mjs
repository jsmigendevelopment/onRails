import assert from "node:assert/strict";
import fs, { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fixture, links, seeded } from "./preflight-back-fixture.mjs";
import { put, read } from "./helpers.mjs";
import { fakePowerShell, WIN_OWN } from "./preflight-fakes.mjs";

async function withFsHook(method, hook, body) {
  const original = fs[method];
  fs[method] = (...args) => hook(original, ...args);
  syncBuiltinESMExports();
  try {
    return await body();
  } finally {
    fs[method] = original;
    syncBuiltinESMExports();
  }
}

function swapCache({ root, cache, dir, name, git }, content) {
  put(dir, `docs/${name}`, content);
  git(dir, "add", `docs/${name}`);
  const held = join(root, "held-cache");
  return {
    held,
    swap() {
      renameSync(cache, held);
      symlinkSync(join(dir, "docs"), cache, "dir");
    },
  };
}

test("a limited /back rerun invalidates the checkout's passing local record", async () => {
  const { run } = await seeded();
  const cached = await run({ flags: ["--record-local", "--if-changed", "--json"] });
  assert.equal(JSON.parse(cached.output).skipped, true);

  const limited = await run({ flags: ["--record-local", "--json"], bases: [] });
  assert.equal(limited.code, 0, limited.output);
  const git = JSON.parse(limited.output).results.find(({ id }) => id === "git");
  assert.equal(git.status, "limited");
  assert.match(git.detail, /no verified empty hooks folder/);

  const retried = await run({ flags: ["--record-local", "--if-changed", "--json"] });
  assert.equal(retried.code, 0, retried.output);
  assert.ok(retried.calls.includes("git rev-parse --show-toplevel"));
  assert.equal(JSON.parse(retried.output).results.find(({ id }) => id === "git").status, "ok");
});

test("a failed removal warns and a limited /back rerun leaves no usable record", async () => {
  const { cache, name, run } = await seeded();
  let attempted = false;
  const limited = await withFsHook("rmSync", (remove, path, ...args) => {
    if (basename(path) !== name) return remove(path, ...args);
    attempted = true;
    throw Object.assign(new Error("read-only cache directory"), { code: "EACCES" });
  }, () => run({ flags: ["--record-local", "--json"], bases: [] }));
  assert.equal(attempted, true);
  assert.equal(limited.code, 0, limited.output);
  assert.match(JSON.parse(limited.output).warnings.join("\n"), /could not remove the previous local preflight record/i);
  assert.equal(read(cache, name), "", "the record was retired even though it could not be unlinked");

  const retried = await run({ flags: ["--record-local", "--if-changed", "--json"] });
  assert.equal(retried.code, 0, retried.output);
  assert.ok(retried.calls.includes("git rev-parse --show-toplevel"));
  assert.equal(JSON.parse(read(cache, name)).gitWriteVerified, true);
});

test("a read-only cache cannot skip probes when a limited run cannot retire the record", {
  skip: (process.platform === "win32" || process.getuid() === 0) && "requires unprivileged POSIX permissions",
}, async () => {
  const { cache, file, record, run } = await seeded();
  chmodSync(file, 0o400);
  chmodSync(cache, 0o500);
  try {
    const refuse = (original, path, ...args) => {
      if (basename(path) !== basename(file)) return original(path, ...args);
      throw Object.assign(new Error("read-only cache"), { code: "EACCES" });
    };
    const limited = await withFsHook("rmSync", refuse, () =>
      withFsHook("openSync", refuse, () => run({ flags: ["--record-local", "--json"], bases: [] })));
    assert.match(JSON.parse(limited.output).warnings.join("\n"), /could not remove the previous local preflight record/i);
    assert.equal(read(cache, basename(file)), record);
    const retried = await run({ flags: ["--record-local", "--if-changed", "--json"] });
    assert.ok(retried.calls.includes("git rev-parse --show-toplevel"));
    assert.equal(JSON.parse(retried.output).skipped, undefined);
  } finally {
    chmodSync(cache, 0o700);
    chmodSync(file, 0o600);
  }

  const restored = await run({ flags: ["--record-local", "--if-changed", "--json"] });
  assert.equal(restored.code, 0, restored.output);
  assert.equal(JSON.parse(restored.output).skipped, undefined);
  assert.ok(restored.calls.includes("git rev-parse --show-toplevel"));
  const cached = await run({ flags: ["--record-local", "--if-changed", "--json"] });
  assert.equal(JSON.parse(cached.output).skipped, true);
});

test("a limited run invalidates a pass when both cache directories are read-only", {
  skip: (process.platform === "win32" || process.getuid() === 0) && "requires unprivileged POSIX permissions",
}, async () => {
  const { cache, file, name, record, run } = await seeded();
  const flags = ["--record-local", "--if-changed", "--json"];
  assert.equal(JSON.parse((await run({ flags })).output).skipped, true);

  chmodSync(file, 0o400);
  chmodSync(cache, 0o500);
  chmodSync(dirname(cache), 0o500);
  try {
    const limited = await run({ flags: ["--record-local", "--json"], bases: [] });
    assert.equal(limited.code, 0, limited.output);
    assert.equal(JSON.parse(limited.output).results.find(({ id }) => id === "git").status, "limited");
    assert.equal(read(cache, name), record);
  } finally {
    chmodSync(dirname(cache), 0o700);
    chmodSync(cache, 0o700);
    chmodSync(file, 0o600);
  }

  const retried = await run({ flags });
  assert.equal(retried.code, 0, retried.output);
  assert.equal(JSON.parse(retried.output).skipped, undefined);
  assert.ok(retried.calls.includes("git rev-parse --show-toplevel"));
  assert.equal(JSON.parse((await run({ flags })).output).skipped, true);
});

test("a limited run fails when the cache and fallback state cannot be written", {
  skip: (process.platform === "win32" || process.getuid() === 0) && "requires unprivileged POSIX permissions",
}, async () => {
  const { cache, file, name, record, run } = await seeded();
  const state = join(dirname(cache), "state");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  chmodSync(file, 0o400);
  for (const folder of [cache, state, dirname(cache)]) chmodSync(folder, 0o500);
  try {
    const flags = ["--record-local"];
    const limited = await run({ flags: [...flags, "--json"], bases: [] });
    assert.equal(limited.code, 1, limited.output);
    const report = JSON.parse(limited.output);
    assert.equal(report.ok, false);
    assert.equal(report.results.find(({ id }) => id === "git").status, "limited");
    assert.ok(report.results.some(({ detail }) => detail.includes(file) && /delete/i.test(detail)));
    const rendered = await run({ flags, bases: [] });
    assert.equal(rendered.code, 1, rendered.output);
    assert.doesNotMatch(rendered.output, /Environment: ok/);
    assert.ok(rendered.output.includes(file));
    assert.equal(read(cache, name), record);
  } finally {
    for (const folder of [dirname(cache), state, cache]) chmodSync(folder, 0o700);
    chmodSync(file, 0o600);
  }

  rmSync(file);
  const flags = ["--record-local", "--if-changed", "--json"];
  const retried = await run({ flags });
  assert.equal(retried.code, 0, retried.output);
  assert.equal(JSON.parse(retried.output).skipped, undefined);
  assert.ok(retried.calls.includes("git rev-parse --show-toplevel"));
  assert.equal(JSON.parse((await run({ flags })).output).skipped, true);
});

test("a read-only child probe directory cannot reuse the checkout root's record", {
  skip: (process.platform === "win32" || process.getuid() === 0) && "requires unprivileged POSIX permissions",
}, async () => {
  const { dir, run } = await seeded();
  const child = join(dir, "readonly");
  mkdirSync(child, { mode: 0o500 });
  const flags = ["--record-local", "--if-changed", "--json"];
  assert.equal(JSON.parse((await run({ flags })).output).skipped, true);
  try {
    const result = await run({ flags, cwd: child });
    const report = JSON.parse(result.output);
    assert.equal(report.skipped, undefined);
    assert.equal(result.code, 1, result.output);
    assert.equal(report.state, false);
    assert.equal(report.results.find(({ id }) => id === "repo").status, "blocked");
    assert.equal(JSON.parse((await run({ flags })).output).skipped, true);
  } finally {
    chmodSync(child, 0o700);
  }
});

test("AC-1195-2: a cache link into main or another worktree is ignored for reads and writes", links, async (t) => {
  for (const linked of [false, true]) {
    await t.test(linked ? "another worktree" : "the current checkout", async () => {
      const { root, dir, cache, git, run } = fixture();
      const checkout = linked ? join(root, "other") : dir;
      if (linked) {
        git(dir, "worktree", "add", "--quiet", "--detach", checkout);
      }
      assert.equal((await run()).code, 0);
      const [record] = readdirSync(cache);
      renameSync(cache, join(checkout, "cache"));
      git(checkout, "add", "cache");
      symlinkSync(join(checkout, "cache"), cache, "dir");

      const attempt = async () => {
        const accessed = [];
        const observe = (method) => (call, path, ...args) => {
          // Match through the symlink, through its resolved path, and through a pinned directory descriptor.
          if (typeof path === "string" && (basename(path) === record || basename(path).startsWith(".write-"))) {
            accessed.push({ method, path });
          }
          return call(path, ...args);
        };
        const result = await withFsHook("openSync", observe("openSync"), () =>
          withFsHook("readFileSync", observe("readFileSync"), () =>
            withFsHook("writeFileSync", observe("writeFileSync"), () => run())));
        assert.deepEqual(accessed, [], "preflight opened the linked record or attempted a write through the cache link");
        return result;
      };
      const withPassingRecord = await attempt();
      assert.ok(withPassingRecord.calls.length, withPassingRecord.output);
      put(checkout, `cache/${record}`, "tracked sentinel\n");
      git(checkout, "add", "cache");
      const withStaleRecord = await attempt();
      assert.ok(withStaleRecord.calls.length);
      assert.equal(git(checkout, "diff", "--name-only"), "");
      assert.equal(read(checkout, `cache/${record}`), "tracked sentinel\n");
      assert.deepEqual(readdirSync(join(checkout, "cache")), [record]);
      assert.ok(lstatSync(cache).isSymbolicLink());
    });
  }
});

test("non-Linux cache I/O refuses folders another account can write", async (t) => {
  const windows = process.platform === "win32";
  for (const folder of [".onrails", "preflight"]) {
    await t.test(folder, async () => {
      const { cache, name, run } = await seeded();
      const unsafe = realpathSync.native(folder === ".onrails" ? dirname(cache) : cache);
      if (!windows) chmodSync(unsafe, folder === ".onrails" ? 0o770 : 0o702);
      const system = windows ? {
        winAcls: fakePowerShell({ [unsafe]: [...WIN_OWN, "Allow S-1-5-32-545 2"] }),
      } : { platform: "darwin", macAcls: (paths) => new Map(paths.map((path) => [path, []])) };
      const opened = [];
      const result = await withFsHook("openSync", (open, path, ...args) => {
        if (typeof path === "string" && (basename(path) === name || basename(path).startsWith(".write-"))) opened.push(path);
        return open(path, ...args);
      }, () => run({ system }));
      assert.deepEqual(opened, [], "the unsafe cache was opened for reading or writing");
      assert.ok(result.calls.length, result.output);
    });
  }
});

test("macOS refuses a 0700 cache with an ACL granting another account write access", {
  skip: process.platform === "win32" && "POSIX mode fixture",
}, async () => {
  const { cache, run } = fixture();
  const system = { platform: "darwin", macAcls: (paths) => new Map(paths.map((path) => [path, []])) };
  assert.equal((await run({ system })).code, 0);
  const [name] = readdirSync(cache);
  chmodSync(cache, 0o700);
  assert.equal(lstatSync(cache).mode & 0o777, 0o700);
  const real = realpathSync.native(cache);
  assert.match((await run({ system })).output, /Skipped the probes/);

  system.macAcls = (paths) => new Map(paths.map((path) => [path, path === real ? ["user:other (entry 0)"] : []]));
  const opened = [];
  const result = await withFsHook("openSync", (open, path, ...args) => {
    if (typeof path === "string" && (basename(path) === name || basename(path).startsWith(".write-"))) opened.push(path);
    return open(path, ...args);
  }, () => run({ system }));
  assert.deepEqual(opened, [], "the ACL must prevent both cache reads and writes");
  assert.ok(result.calls.length, result.output);
});

test("a cache directory swapped before the read cannot supply a hit", links, async () => {
  const example = await seeded();
  const { dir, cache, file, name, record, run } = example;
  const { swap } = swapCache(example, record);
  const result = await withFsHook("openSync", (open, path, flags, ...rest) => {
    const fd = open(path, flags, ...rest);
    if (typeof path === "string" && basename(path) === basename(file)) swap();
    return fd;
  }, run);
  assert.ok(lstatSync(cache).isSymbolicLink(), "the cache was swapped");
  assert.ok(result.calls.length, result.output);
  assert.equal(read(dir, `docs/${name}`), record);
});

test("a cache directory swapped after writing the temp file cannot receive the record", links, async () => {
  const example = await seeded();
  const { dir, cache, name, record, git, run } = example;
  const { held, swap } = swapCache(example, "tracked sentinel\n");
  const result = await withFsHook("writeFileSync", (write, file, data, ...rest) => {
    write(file, data, ...rest);
    if (typeof file !== "number" || data !== record) return;
    // Give the redirected path a source with the same name, so a misplaced rename would succeed.
    const temp = readdirSync(cache).find((entry) => entry.startsWith(".write-"));
    write(join(dir, "docs", temp), "alternate source\n");
    swap();
  }, () => run({ flags: ["--record-local"] }));
  assert.ok(lstatSync(cache).isSymbolicLink(), "the cache was swapped");
  assert.equal(result.code, 0, result.output);
  assert.equal(git(dir, "diff", "--name-only"), "");
  assert.equal(read(dir, `docs/${name}`), "tracked sentinel\n");
  assert.equal(read(held, name), record);
});

test("a cache directory swapped after rename loses the new record", {
  skip: process.platform !== "linux" && "Linux directory descriptor fixture",
}, async () => {
  const example = await seeded();
  const { dir, cache, name, run } = example;
  const { held, swap } = swapCache(example, "tracked sentinel\n");
  const result = await withFsHook("renameSync", (rename, from, to) => {
    rename(from, to);
    if (basename(to) === name) swap();
  }, () => run({ flags: ["--record-local"] }));
  assert.ok(lstatSync(cache).isSymbolicLink(), "the cache was swapped");
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readdirSync(held), []);
  assert.equal(read(dir, `docs/${name}`), "tracked sentinel\n");
});

test("a local record with malformed UTF-8 after its fingerprint is a cache miss", async () => {
  const { cache, name, record, run } = await seeded();
  put(cache, name, Buffer.concat([Buffer.from(record.trimEnd()), Buffer.from([0xff, 0x0a])]));
  const result = await run();
  assert.ok(result.calls.length, result.output);
  assert.equal(read(cache, name), record);
});

test("a short first read cannot hide invalid UTF-8 after a passing record", async () => {
  const { cache, name, record, run } = await seeded();
  put(cache, name, Buffer.concat([Buffer.from(record), Buffer.from([0xff])]));
  let reads = 0;
  const result = await withFsHook("readSync", (readBytes, fd, buffer, offset = 0, length = buffer.length, position = null) => {
    const count = reads++ === 0 ? Buffer.byteLength(record) : length;
    return readBytes(fd, buffer, offset, count, position);
  }, run);
  assert.ok(reads > 1, "the reader must check beyond the first read");
  assert.ok(result.calls.length, result.output);
  assert.equal(read(cache, name), record);
});

test("EOF before the cache file's reported size is a miss", async () => {
  const { cache, name, record, run } = await seeded();
  put(cache, name, record + "unread data");
  let short = false;
  const result = await withFsHook("readSync", (readBytes, fd, buffer, offset = 0, _length, position = null) => {
    if (short) return 0;
    short = true;
    return readBytes(fd, buffer, offset, Buffer.byteLength(record), position);
  }, run);
  assert.equal(short, true);
  assert.ok(result.calls.length, result.output);
  assert.equal(read(cache, name), record);
});

test("a home folder inside the checkout does not get a preflight directory", async () => {
  const { dir, run } = fixture();
  assert.ok((await run({ system: { home: dir } })).calls.length);
  assert.equal(existsSync(join(dir, ".onrails")), false);
});

test("a symlink as the .onrails parent is ignored", links, async () => {
  const { dir, cache, name, record, run } = await seeded();
  renameSync(dirname(cache), join(dir, "redirect"));
  symlinkSync(join(dir, "redirect"), dirname(cache), "dir");
  assert.ok((await run()).calls.length);
  assert.equal(read(dir, `redirect/preflight/${name}`), record);
});

test("a dangling cache-directory link is left alone", links, async () => {
  const { dir, home, cache, run } = fixture();
  mkdirSync(join(home, ".onrails"));
  const missing = join(dir, "missing");
  symlinkSync(missing, cache, "dir");
  assert.ok((await run()).calls.length);
  assert.equal(existsSync(missing), false);
  assert.ok(lstatSync(cache).isSymbolicLink());
});

test("a record-file symlink is neither used for a hit nor replaced", links, async () => {
  const { dir, file, record, run } = await seeded();
  const target = join(dir, "tracked-record");
  renameSync(file, target);
  symlinkSync(target, file, "file");
  assert.ok((await run()).calls.length);
  assert.equal(read(dir, "tracked-record"), record);
  assert.ok(lstatSync(file).isSymbolicLink());
});

test("a record hard-linked into the checkout is neither reused nor replaced", async () => {
  const { dir, file, record, run } = await seeded();
  const target = join(dir, "tracked-record");
  linkSync(file, target);
  assert.ok((await run()).calls.length);
  assert.equal(lstatSync(file).nlink, 2);
  assert.equal(read(dir, "tracked-record"), record);
});

test("an oversized cache file cannot supply a passing record", async () => {
  const { cache, name, record, run } = await seeded();
  put(cache, name, record + "x".repeat(1_600_000));
  assert.ok((await run()).calls.length);
  assert.equal(read(cache, name), record);
});

test("a cache redirected while the probes run cannot change a checkout", links, async () => {
  const { dir, cache, run } = fixture();
  put(dir, "redirect/tracked", "sentinel\n");
  mkdirSync(dirname(cache));
  const loopback = async () => {
    symlinkSync(join(dir, "redirect"), cache, "dir");
    return { ok: true, detail: "ok" };
  };
  assert.ok((await run({ system: { loopback } })).calls.length);
  assert.deepEqual(readdirSync(join(dir, "redirect")), ["tracked"]);
  assert.equal(read(dir, "redirect/tracked"), "sentinel\n");
});

test("concurrent passes leave one complete cache record", async () => {
  const { cache, run } = fixture();
  const results = await Promise.all([run(), run()]);
  assert.ok(results.every(({ code, calls }) => code === 0 && calls.length > 0));
  const names = readdirSync(cache);
  assert.equal(names.length, 1);
  const saved = JSON.parse(read(cache, names[0]));
  assert.equal(saved.gitWriteVerified, true);
  assert.match(saved.environment, /^- \*\*Environment:\*\* ok · checked/);
  assert.match((await run()).output, /Skipped the probes/);
});

test("the unversioned parked record cannot stand in for a current local record", async () => {
  const { cache, name, record, run } = await seeded();
  put(cache, name, JSON.parse(record).environment + "\n");
  assert.ok((await run()).calls.length);
});

test("a record from an unknown format version is a miss", async () => {
  const { cache, name, record, run } = await seeded();
  put(cache, name, JSON.stringify({ ...JSON.parse(record), version: 99 }));
  assert.ok((await run()).calls.length);
});

test("a passing local record with a missing or false Git verification marker is a miss", async (t) => {
  for (const gitWriteVerified of [undefined, false, "true"]) {
    await t.test(String(gitWriteVerified), async () => {
      const { cache, name, record, run } = await seeded();
      put(cache, name, JSON.stringify({ ...JSON.parse(record), gitWriteVerified }));
      assert.ok((await run()).calls.length);
    });
  }
});
