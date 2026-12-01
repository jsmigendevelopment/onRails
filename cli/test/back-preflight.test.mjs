import assert from "node:assert/strict";
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../../.agents/skills/ask/scripts/preflight.mjs";
import { spawnSync } from "./child.mjs";
import { logger, put, read, safeEnv, tmp } from "./helpers.mjs";
import { fakeSys, HEALTHY } from "./preflight-fakes.mjs";

const skill = new URL("../../.agents/skills/back/", import.meta.url);
const back = read(fileURLToPath(skill), "SKILL.md");
const [, command] = /node \.agents\/skills\/ask\/scripts\/preflight\.mjs ([^`]+)`/.exec(back);
const backFlags = command.split(" ");
const links = { skip: process.platform === "win32" && "requires permission to create symlinks" };

function fixture() {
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
  const run = async ({ flags = backFlags, system = {}, cwd = dir } = {}) => {
    const sys = { ...fakeSys({ answers: HEALTHY }), home, ...system };
    const log = logger();
    const code = await main([cwd, ...flags], { sys, log, bases: [root] });
    return { code, output: log.text(), calls: sys.calls };
  };
  return { root, dir, home, cache: join(home, ".onrails", "preflight"), git, init, run };
}

test("AC-1132-1: preflight from /back leaves main untouched and stores a reusable local record", async () => {
  const { dir, cache, git, run } = fixture();
  const first = await run();
  assert.equal(first.code, 0, first.output);
  assert.ok(first.calls.length);
  assert.equal(git(dir, "diff", "HEAD", "--name-only"), "");
  assert.equal(git(dir, "ls-files", "--others", "--exclude-standard"), "");
  const records = readdirSync(cache);
  assert.equal(records.length, 1);
  assert.match(read(cache, records[0]), /\*\*Environment:\*\* ok · checked/);
  const second = await run();
  assert.deepEqual(second.calls, []);
  assert.match(second.output, /Skipped the probes/);
});

test("AC-1132-2: a cache link into main or another worktree is ignored for reads and writes", links, async (t) => {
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

      const withPassingRecord = await run();
      assert.ok(withPassingRecord.calls.length, withPassingRecord.output);
      put(checkout, `cache/${record}`, "tracked sentinel\n");
      git(checkout, "add", "cache");
      const withStaleRecord = await run();
      assert.ok(withStaleRecord.calls.length);
      assert.equal(git(checkout, "diff", "--name-only"), "");
      assert.equal(read(checkout, `cache/${record}`), "tracked sentinel\n");
      assert.deepEqual(readdirSync(join(checkout, "cache")), [record]);
      assert.ok(lstatSync(cache).isSymbolicLink());
    });
  }
});

test("AC-1132-3: replacing a checkout at the same path invalidates its successful local record", async () => {
  const { root, dir, cache, init, run } = fixture();
  assert.equal((await run()).code, 0);
  const original = readdirSync(cache);
  assert.equal(original.length, 1);
  renameSync(dir, join(root, "previous"));
  init();

  const replaced = await run();
  assert.equal(replaced.code, 0, replaced.output);
  assert.ok(replaced.calls.length, replaced.output);
  const records = readdirSync(cache);
  assert.equal(records.length, 2);
  assert.ok(records.includes(original[0]));
  assert.match((await run()).output, /Skipped the probes/);
});

async function seeded() {
  const example = fixture();
  assert.equal((await example.run()).code, 0);
  const [name] = readdirSync(example.cache);
  return { ...example, name, file: join(example.cache, name), record: read(example.cache, name) };
}

test("a planted Environment line in tracked state cannot stand in for the local record", async () => {
  const { dir, cache, record, run } = await seeded();
  rmSync(cache, { recursive: true });
  put(dir, "docs/state.md", record);
  assert.ok((await run()).calls.length);
  assert.equal(read(dir, "docs/state.md"), record);
});

test("a local record is ignored when the sandbox fingerprint changes", async () => {
  const { run } = await seeded();
  assert.ok((await run({ system: { hostname: "another-host" } })).calls.length);
});

test("a failed local record always triggers another probe", async () => {
  const { run } = fixture();
  const system = { loopback: async () => ({ ok: false, detail: "blocked" }) };
  assert.equal((await run({ system })).code, 1);
  assert.ok((await run()).calls.length);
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

test("replacing only .git invalidates the record while the checkout folder stays put", async () => {
  const { root, dir, init, run } = await seeded();
  renameSync(join(dir, ".git"), join(root, "old-git"));
  init();
  assert.ok((await run()).calls.length);
});

test("a checkout replaced during the probes cannot get a record from that run", async () => {
  const { root, dir, cache, init, run } = fixture();
  const loopback = async () => {
    renameSync(dir, join(root, "previous"));
    init();
    return { ok: true, detail: "ok" };
  };
  assert.ok((await run({ system: { loopback } })).calls.length);
  assert.equal(existsSync(cache), false);
  assert.ok((await run()).calls.length);
});

test("concurrent passes leave one complete cache record", async () => {
  const { cache, run } = fixture();
  const results = await Promise.all([run(), run()]);
  assert.ok(results.every(({ code, calls }) => code === 0 && calls.length > 0));
  const names = readdirSync(cache);
  assert.equal(names.length, 1);
  assert.match(read(cache, names[0]), /^- \*\*Environment:\*\* ok · checked.*\n$/);
  assert.match((await run()).output, /Skipped the probes/);
});

test("a replacement checkout cannot reuse the old record even if it keeps the Git directory", async () => {
  const { root, dir, run } = await seeded();
  renameSync(dir, join(root, "previous"));
  put(dir, "docs/state.md", "# State\n");
  renameSync(join(root, "previous", ".git"), join(dir, ".git"));
  assert.ok((await run()).calls.length);
});
