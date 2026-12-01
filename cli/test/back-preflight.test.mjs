import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { back, fixture, links, seeded } from "./back-preflight-fixture.mjs";
import { spawnSync } from "./child.mjs";
import { put, read, safeEnv } from "./helpers.mjs";
import { fakeSys, HEALTHY } from "./preflight-fakes.mjs";

const cli = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));

test("/back includes other active sessions in the pull-request handoff for state.md", () => {
  const activity = /^4\. \*\*Who else is working\?\*\*.*$/m.exec(back)?.[0] ?? "";
  assert.match(activity, /other active sessions.*`docs\/state\.md`.*pull request in step 9/);
});

test("/back clears stale session entries when no other sessions are active", () => {
  const activity = /^4\. \*\*Who else is working\?\*\*.*$/m.exec(back)?.[0] ?? "";
  assert.match(activity, /`docs\/state\.md`.*No other active sessions.*stale session list/);
});

test("top-level CLI help lists --record-local for preflight", () => {
  const result = spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8", env: safeEnv(), timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /onrails preflight[^\n]*\[--record \| --record-local\]/);
});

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

test("AC-1132-1: /back disables Git hooks on a marked-read main", {
  skip: process.platform === "win32" && "POSIX hook fixture",
}, async () => {
  const { dir, env, git, run } = fixture();
  const marked = await run({ flags: ["--mark-read"] });
  assert.equal(marked.code, 0, marked.output);
  const hook = ".git/hooks/reference-transaction";
  put(dir, hook, "#!/bin/sh\nprintf 'hook ran\\n' > docs/state.md\n");
  chmodSync(join(dir, hook), 0o755);
  const fake = fakeSys({ answers: HEALTHY });
  const configSeen = [];
  const system = {
    run(cmd, args, opts) {
      if (cmd !== "git") return fake.run(cmd, args, opts);
      configSeen.push(opts.config);
      for (const setting of opts.config ?? []) {
        assert.deepEqual(readdirSync(setting.slice("core.hooksPath=".length)), []);
      }
      const config = (opts.config ?? []).flatMap((value) => ["-c", value]);
      if (args[0] === "ls-remote") return fake.run(cmd, args, opts);
      const result = spawnSync("git", [...config, ...args], { cwd: opts.cwd, env, encoding: "utf8", timeout: 5000 });
      return { ok: result.status === 0, out: result.stdout };
    },
    identity(cmd, args) {
      if (cmd === "git") configSeen.push(args.slice(0, 2));
      return null;
    },
  };
  git(dir, "remote", "add", "origin", "https://github.com/acme/app.git");
  const first = await run({ system });
  assert.equal(first.code, 0, first.output);
  assert.match(first.output, /made and deleted a temp branch/);
  assert.equal(read(dir, "docs/state.md"), "# State\n");
  assert.equal(git(dir, "diff", "HEAD", "--name-only"), "");
  assert.equal(configSeen.length, 8, "the Git, GitHub, CI and identity probes ran");
  const [setting] = configSeen[0];
  assert.match(setting, /^core\.hooksPath=.+/);
  assert.ok(!existsSync(setting.slice("core.hooksPath=".length)), "the hooks folder was removed");
  assert.deepEqual(configSeen.slice(0, -1), Array.from({ length: 7 }, () => [setting]));
  assert.deepEqual(configSeen.at(-1), ["-c", setting]);

  const legacy = await run({ flags: ["--json"], system });
  assert.equal(JSON.parse(legacy.output).read, true);
  assert.equal(read(dir, "docs/state.md"), "hook ran\n", "legacy probes still run the hook");
});

test("AC-1132-1: /back checks read-only Git refs without a writable temp base", {
  skip: (process.platform === "win32" || process.getuid?.() === 0) && "needs POSIX write permissions",
}, async () => {
  const { root, dir, cache, env, run } = fixture();
  const marked = await run({ flags: ["--mark-read"] });
  assert.equal(marked.code, 0, marked.output);
  mkdirSync(cache, { recursive: true });
  const refs = join(dir, ".git", "refs", "heads");
  const base = join(root, "read-only-temp");
  mkdirSync(base);
  chmodSync(base, 0o500);
  chmodSync(refs, 0o500);
  const fake = fakeSys({ answers: HEALTHY });
  const writes = [];
  try {
    const result = await run({
      bases: [base],
      system: {
        run(cmd, args, opts) {
          if (cmd !== "git" || args[0] === "ls-remote") return fake.run(cmd, args, opts);
          const config = (opts.config ?? []).flatMap((value) => ["-c", value]);
          if (args[0] === "branch") writes.push(config);
          const git = spawnSync(cmd, [...config, ...args], { cwd: opts.cwd, env, encoding: "utf8", timeout: 5000 });
          return { ok: git.status === 0, out: git.stdout + git.stderr };
        },
      },
    });
    assert.deepEqual(writes, [["-c", "core.hooksPath=/dev/null"]], result.output);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /can't write \.git/);
    const [record] = readdirSync(cache);
    assert.match(read(cache, record), /\*\*Environment:\*\* open: git/);
  } finally {
    chmodSync(refs, 0o700);
    chmodSync(base, 0o700);
  }
});

test("an unverified Git write cannot leave a passing local record", links, async () => {
  const { root, cache, run } = fixture();
  const unresolvedPath = join(root, "unread-path");
  symlinkSync(unresolvedPath, unresolvedPath, "dir");
  const system = fakeSys({ answers: HEALTHY, env: { PATH: unresolvedPath }, missing: ["git"] });
  const result = await run({ flags: ["--record-local", "--json"], system });
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(result.output).results.find(({ id }) => id === "git").status, "limited");
  assert.equal(existsSync(cache), false);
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

test("a replacement checkout cannot reuse the old record even if it keeps the Git directory", async () => {
  const { root, dir, run } = await seeded();
  renameSync(dir, join(root, "previous"));
  put(dir, "docs/state.md", "# State\n");
  renameSync(join(root, "previous", ".git"), join(dir, ".git"));
  assert.ok((await run()).calls.length);
});
