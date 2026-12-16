import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, linkSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { realSys } from "../../.agents/skills/ask/scripts/preflight-sys.mjs";
import { back, backSys, fixture, links, seeded } from "./preflight-back-fixture.mjs";
import { spawnSync } from "./child.mjs";
import { put, read, safeEnv } from "./helpers.mjs";
import { fakePowerShell, HEALTHY } from "./preflight-fakes.mjs";

const cli = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));
test("/back records other active sessions in the step 9 state update", () => {
  const activity = /^4\. \*\*Who else is working\?\*\*.*$/m.exec(back)?.[0] ?? "";
  const update = /^9\. \*\*Before the session ends,\*\*.*$/m.exec(back)?.[0] ?? "";
  assert.match(activity, /other active sessions.*`docs\/state\.md` update in step 9/);
  assert.match(update, /and update `docs\/state\.md`\. Overwrite it/);
});

test("/back clears stale session entries when no other sessions are active", () => {
  const activity = /^4\. \*\*Who else is working\?\*\*.*$/m.exec(back)?.[0] ?? "";
  assert.match(activity, /`docs\/state\.md`.*No other active sessions.*stale session list/);
});

test("/back resumes an uninitialized kickoff in place and keeps the existing /afk and retro timing", () => {
  const resume = back.split("\n").find((line) => line.includes("A paused kickoff."));
  const closure = back.split("\n").find((line) => line.includes("**Close the `/afk` section**"));
  const retro = back.split("\n").find((line) => line.startsWith("6. **Retro, after a long run.**"));
  assert.match(resume, /Resume `\/idea` at the first line its coverage map hasn't ticked/);
  assert.match(closure, /before triage, but never edit `docs\/state\.md` here[^\n]*adds `Ended by \/back at <time, UTC>` to that section/); // #1133: the loop adds the line by pull request
  assert.match(retro, /already has a retro for this run\. Start it in a background sub-agent/);
});

test("top-level CLI help lists --record-local and --mark-read for preflight", () => {
  const result = spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8", env: safeEnv(), timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /onrails preflight[^\n]*\[--record \| --record-local\]/);
  assert.match(result.stdout, /onrails preflight[^\n]*\[--mark-read\]/);
});

test("AC-1195-1: preflight from /back leaves main untouched and stores a reusable local record", async () => {
  const { root, dir, cache, env, git, run } = fixture();
  const npmEnv = safeEnv({ ...env, npm_config_cache: join(root, "npm-cache"), npm_config_logs_dir: join(root, "npm-logs") });
  const system = backSys({ env: npmEnv });
  const runFake = system.run;
  system.run = (cmd, args, opts) => {
    const answer = runFake(cmd, args, opts);
    if (cmd !== "git" || !["rev-parse", "config", "branch"].includes(args[0])) return answer;
    const result = spawnSync("git", args, { cwd: opts.cwd, env: { ...env, ...opts.env }, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    return { ok: true, out: result.stdout.trim() };
  };
  const first = await run({ system });
  assert.equal(first.code, 0, first.output);
  assert.ok(first.calls.length);
  assert.equal(git(dir, "diff", "HEAD", "--name-only"), "");
  assert.equal(git(dir, "ls-files", "--others", "--exclude-standard"), "");
  const records = readdirSync(cache);
  assert.equal(records.length, 1);
  const record = JSON.parse(read(cache, records[0]));
  assert.equal(record.version, 1);
  assert.equal(record.gitWriteVerified, true);
  assert.match(record.environment, /\*\*Environment:\*\* ok · checked/);
  const second = await run({ system: backSys({ env: npmEnv }) });
  assert.deepEqual(second.calls, []);
  assert.match(second.output, /Skipped the probes/);
});

test("the fixture uses the native platform and Windows ACL reader", async () => {
  const { cache, run } = fixture();
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    const flags = ["--record-local", "--json"];
    const native = await run({ flags });
    const explicit = await run({ flags, system: { platform: "win32", winAcls: fakePowerShell() } });
    const report = JSON.parse(native.output);
    assert.equal(native.code, 0, native.output);
    assert.equal(report.fingerprint, JSON.parse(explicit.output).fingerprint);
    assert.equal(report.results.find(({ id }) => id === "git").status, "ok");
    assert.equal(readdirSync(cache).length, 1);
  } finally {
    Object.defineProperty(process, "platform", descriptor);
  }
});

test("/back uses a fresh empty hooks folder on a marked-read main", {
  skip: process.platform === "win32" && "POSIX hook fixture",
}, async () => {
  const { dir, env, git, run } = fixture();
  const marked = await run({ flags: ["--mark-read"] });
  assert.equal(marked.code, 0, marked.output);
  const hook = ".git/hooks/reference-transaction";
  put(dir, hook, "#!/bin/sh\nprintf 'hook ran\\n' > docs/state.md\n");
  chmodSync(join(dir, hook), 0o755);
  const fake = backSys();
  const configSeen = [];
  const system = {
    run(cmd, args, opts) {
      if (cmd !== "git") return fake.run(cmd, args, opts);
      const { GIT_CONFIG_COUNT, GIT_CONFIG_KEY_0, GIT_CONFIG_VALUE_0 } = opts.env ?? {};
      configSeen.push(GIT_CONFIG_COUNT ? [`${GIT_CONFIG_KEY_0}=${GIT_CONFIG_VALUE_0}`] : undefined);
      if (GIT_CONFIG_COUNT) {
        assert.equal(GIT_CONFIG_COUNT, "1");
        assert.deepEqual(readdirSync(GIT_CONFIG_VALUE_0), []);
      }
      if (args[0] === "ls-remote") return fake.run(cmd, args, opts);
      const result = spawnSync("git", args, { cwd: opts.cwd, env: { ...env, ...opts.env }, encoding: "utf8", timeout: 5000 });
      return { ok: result.status === 0, out: result.stdout };
    },
  };
  git(dir, "remote", "add", "origin", "https://github.com/acme/app.git");
  const first = await run({ system });
  assert.equal(first.code, 0, first.output);
  assert.match(first.output, /made and deleted a temp branch/);
  assert.equal(read(dir, "docs/state.md"), "# State\n");
  assert.equal(git(dir, "diff", "HEAD", "--name-only"), "");
  const [setting] = configSeen[0];
  assert.match(setting, /^core\.hooksPath=.+/);
  assert.ok(!existsSync(setting.slice("core.hooksPath=".length)), "the hooks folder was removed");
  assert.deepEqual(configSeen, [...Array.from({ length: 5 }, () => [setting]), undefined, undefined, undefined],
    "the Git write probe uses the hooks override and the GitHub and Actions checks run normally");
  configSeen.length = 0;
  await run({ flags: ["--record-local"], system });
  assert.notEqual(configSeen[0][0], setting, "each run gets a new empty folder");

  const legacy = await run({ flags: ["--json"], system });
  assert.equal(JSON.parse(legacy.output).read, true);
  assert.equal(read(dir, "docs/state.md"), "hook ran\n", "legacy probes still run the hook");
});

test("/back runs a Windows git.cmd shim with backslashes only in the hooks environment", async () => {
  const { root, run } = fixture();
  const bin = join(realpathSync.native(root), "bin");
  const shim = join(bin, "git.cmd");
  const scratch = process.platform === "win32" ? root : join(root, "scratch\\windows");
  mkdirSync(scratch, { recursive: true });
  put(bin, "git.cmd", "");
  assert.equal((await run({ flags: ["--mark-read", "--record-local"] })).code, 0);
  const fake = backSys({ env: { PATH: bin, PATHEXT: ".CMD", ComSpec: "C:\\Windows\\System32\\cmd.exe" } });
  const overrides = [], lookups = [];
  const git = realSys({ platform: "win32", env: fake.env, start(file, args, opts) {
    assert.equal(file, fake.env.ComSpec);
    const prefix = '""' + shim + '" ';
    assert.ok(args[4].startsWith(prefix));
    const words = args[4].slice(prefix.length, -1).split(" ");
    assert.ok(words.every((word) => !word.includes("\\")), "the shim rejects backslashes in arguments");
    assert.ok(!words.includes("-c"));
    if (opts.env.GIT_CONFIG_COUNT === undefined) lookups.push(words.join(" "));
    else {
      assert.equal(opts.env.GIT_CONFIG_COUNT, "1");
      assert.equal(opts.env.GIT_CONFIG_KEY_0, "core.hooksPath");
      assert.match(opts.env.GIT_CONFIG_VALUE_0, /\\/);
      assert.deepEqual(readdirSync(opts.env.GIT_CONFIG_VALUE_0), []);
      overrides.push(words[0]);
    }
    const answer = fake.run("git", words, opts);
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
    queueMicrotask(() => {
      child.stdout.emit("data", answer.out);
      child.emit("close", answer.ok ? 0 : 1);
    });
    return child;
  } });
  const result = await run({ bases: [scratch], flags: ["--record-local", "--json"], system: {
    ...fake, platform: "win32",
    run: (cmd, args, opts) => cmd === "git" ? git.run(cmd, args, opts) : fake.run(cmd, args, opts),
  } });
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(result.output).results.find(({ id }) => id === "git").status, "ok");
  assert.deepEqual(overrides, ["rev-parse", "config", "rev-parse", "branch", "branch"]);
  assert.deepEqual(lookups, ["remote get-url origin", "ls-remote --heads origin", "remote get-url origin"]);
  assert.ok(fake.calls.some((call) => call.startsWith("npm view ")));
});

test("AC-1195-4: /back reports Git as limited with no private hooks folder and saves no passing record", async () => {
  for (const platform of ["linux", "win32"]) {
    const { cache, run } = fixture();
    const result = await run({
      flags: ["--record-local", "--json"], bases: [],
      system: { platform, winAcls: fakePowerShell() },
    });
    assert.equal(result.code, 0, result.output);
    const git = JSON.parse(result.output).results.find(({ id }) => id === "git");
    assert.equal(git.status, "limited");
    assert.match(git.detail, /no verified empty hooks folder/);
    assert.ok(result.calls.every((call) => !call.startsWith("git ")), result.calls.join("\n"));
    assert.equal(existsSync(cache), false);
  }
});

test("/back verifies removal of its temporary Git ref before saving a passing record", async () => {
  const { cache, run } = fixture();
  const system = backSys({ answers: { ...HEALTHY, "git branch -D": { ok: false } } });
  const result = await run({ flags: ["--record-local", "--json"], system });
  assert.equal(result.code, 1, result.output);
  assert.equal(JSON.parse(result.output).results.find(({ id }) => id === "git").status, "blocked");
  assert.equal(JSON.parse(read(cache, readdirSync(cache)[0])).gitWriteVerified, false);
  assert.ok((await run()).calls.length);
});

test("an unverified Git write cannot leave a passing local record", links, async () => {
  const { root, cache, run } = fixture();
  const unresolvedPath = join(root, "unread-path");
  symlinkSync(unresolvedPath, unresolvedPath, "dir");
  const system = backSys({ env: { PATH: unresolvedPath }, missing: ["git"] });
  const result = await run({ flags: ["--record-local", "--json"], system });
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(result.output).results.find(({ id }) => id === "git").status, "limited");
  assert.equal(existsSync(cache), false);
});

test("/back reports fix when a marked-read checkout pins pnpm 10 and PATH has pnpm 9", async () => {
  const { dir, cache, run } = fixture();
  assert.equal((await run({ flags: ["--record-local", "--mark-read"] })).code, 0);
  put(dir, "package.json", '{"packageManager":"pnpm@10"}');
  const system = backSys({ answers: { ...HEALTHY, "pnpm --version": { ok: true, out: "9.15.0" } } });
  const result = await run({ flags: ["--record-local", "--json"], system });
  const report = JSON.parse(result.output);
  const versions = report.results.find(({ id }) => id === "versions");
  assert.equal(report.read, true);
  assert.equal(result.code, 1, result.output);
  assert.equal(report.results.find(({ id }) => id === "git").status, "ok");
  assert.equal(versions.status, "fix");
  assert.match(versions.detail, /pnpm 9\.15\.0, the project pins 10/);
  assert.equal(system.runs.find(({ line }) => line === "pnpm --version").cwd, dir);
  assert.match(read(cache, readdirSync(cache)[0]), /\*\*Environment:\*\* open: versions/);
  system.calls.length = 0;
  const retried = await run({ system });
  assert.equal(retried.code, 1, retried.output);
  assert.ok(retried.calls.includes("pnpm --version"));
});

test("/back saves no passing record when the package manager row is limited", async () => {
  const { dir, cache, run } = fixture();
  put(dir, "package.json", '{"packageManager":"pnpm@10"}');
  const result = await run({ flags: ["--record-local", "--if-changed", "--json"] });
  assert.equal(result.code, 0, result.output);
  const report = JSON.parse(result.output);
  assert.equal(report.read, false);
  assert.equal(report.results.find(({ id }) => id === "git").status, "ok");
  assert.equal(report.results.find(({ id }) => id === "versions").status, "limited");
  assert.ok(!result.calls.includes("pnpm --version"));
  assert.equal(existsSync(cache), false);
  assert.ok((await run()).calls.length);
});

test("AC-1195-3: replacing a checkout at the same path invalidates its successful local record", async () => {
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
  const line = JSON.parse(record).environment + "\n";
  put(dir, "docs/state.md", line);
  assert.ok((await run()).calls.length);
  assert.equal(read(dir, "docs/state.md"), line);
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

test("/back defers the Playwright launch in an unmarked checkout", async () => {
  const { dir, run } = fixture();
  put(dir, "package.json", '{"devDependencies":{"playwright":"1.0.0"}}');
  put(dir, "node_modules/playwright/package.json", "{}");
  const system = backSys();
  const result = await run({ flags: ["--record-local", "--json"], system });
  const report = JSON.parse(result.output);
  assert.equal(report.read, false);
  assert.equal(report.results.find(({ id }) => id === "browser").status, "limited");
  assert.ok(!system.calls.some((call) => call.startsWith("node ")));
});

test("/back reports a browser fix when Chromium is missing from a marked-read checkout", async () => {
  const { dir, run } = fixture();
  assert.equal((await run({ flags: ["--mark-read", "--record-local"] })).code, 0);
  put(dir, "package.json", '{"devDependencies":{"playwright":"1.0.0"}}');
  put(dir, "node_modules/playwright/package.json", "{}");
  const system = backSys({ answers: { ...HEALTHY, "node -e": { ok: false, out: "Executable doesn't exist" } } });
  const result = await run({ flags: ["--record-local", "--json"], system });
  assert.equal(result.code, 1, result.output);
  const report = JSON.parse(result.output);
  assert.equal(report.read, true);
  const browser = report.results.find(({ id }) => id === "browser");
  assert.equal(browser.status, "fix");
  assert.match(browser.detail, /Chromium didn't start: Executable doesn't exist/);
  assert.match(browser.ladder.map(({ text }) => text).join("\n"), /npm exec playwright install chromium/);
  assert.equal(system.runs.find(({ line }) => line.startsWith("node -e ")).cwd, dir);
});

test("/back checks a file remote as origin in a marked-read checkout, like legacy preflight", async () => {
  const { run } = fixture();
  assert.equal((await run({ flags: ["--mark-read", "--record-local"] })).code, 0);
  const system = backSys({ answers: {
    ...HEALTHY, "git remote get-url origin": { ok: true, out: "file:///repo.git" },
  } });
  const local = await run({ flags: ["--record-local", "--json"], system });
  const report = JSON.parse(local.output);
  assert.equal(report.read, true);
  assert.equal(report.results.find(({ id }) => id === "github").status, "ok");
  assert.deepEqual(local.calls.filter((call) => call.startsWith("git ls-remote")), ["git ls-remote --heads origin"]);
  system.calls.length = 0;
  await run({ flags: ["--json"], system });
  assert.ok(system.calls.includes("git ls-remote --heads origin"));
});

test("/back marks read without following a symlink or hard link to a tracked file", links, async (t) => {
  for (const link of [symlinkSync, linkSync]) {
    await t.test(link.name, async () => {
      const { dir, run, git } = fixture();
      link(join(dir, "docs", "state.md"), join(dir, ".git", "onrails-read"));
      const result = await run({ flags: ["--record-local", "--mark-read"] });
      assert.equal(result.code, 0, result.output);
      assert.equal(git(dir, "diff", "HEAD", "--name-only"), "");
      assert.equal(read(dir, "docs/state.md"), "# State\n");
      assert.match(read(dir, ".git/onrails-read"), /^onrails read /);
    });
  }
});

test("/back clears inherited Git trace paths before launching Git", async () => {
  const { dir, env, git, run } = fixture();
  const trace = join(dir, "docs", "state.md");
  const fake = backSys({ env: { GIT_TRACE: trace, GIT_TRACE2_EVENT: trace } });
  const system = {
    ...fake,
    run(cmd, args, opts) {
      if (cmd !== "git" || args[0] === "ls-remote") return fake.run(cmd, args, opts);
      const result = spawnSync(cmd, args, {
        cwd: opts.cwd, env: { ...env, ...fake.env, ...opts.env }, encoding: "utf8", timeout: 5000,
      });
      return { ok: result.status === 0, out: result.stdout };
    },
  };
  const result = await run({ system });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /made and deleted a temp branch/);
  assert.equal(git(dir, "diff", "HEAD", "--name-only"), "");
});

test("both record flags together are refused before the tracked state file can be written", async () => {
  const { dir, git, run } = fixture();
  const result = await run({ flags: ["--record-local", "--record"] });
  assert.equal(result.code, 2, result.output);
  assert.deepEqual(result.calls, []);
  assert.equal(git(dir, "diff", "HEAD", "--name-only"), "");
});

test("/back tests Git writes in an unborn checkout without editing its config target", links, async () => {
  const { dir, env, git, run } = fixture();
  git(dir, "symbolic-ref", "HEAD", "refs/heads/unborn");
  const config = join(dir, ".git", "config");
  const target = join(dir, "docs", "config");
  put(dir, "docs/config", read(dirname(config), "config"));
  git(dir, "add", "docs/config");
  rmSync(config);
  symlinkSync(target, config, "file");
  const fake = backSys();
  const system = {
    ...fake,
    run(cmd, args, opts) {
      if (cmd !== "git" || args[0] === "ls-remote") return fake.run(cmd, args, opts);
      const result = spawnSync(cmd, args, { cwd: opts.cwd, env: { ...env, ...opts.env }, encoding: "utf8", timeout: 5000 });
      return { ok: result.status === 0, out: result.stdout };
    },
  };
  const result = await run({ system });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /made and deleted a temp symbolic ref/);
  assert.equal(git(dir, "diff", "--name-only"), "");
  assert.equal(git(dir, "for-each-ref", "refs/heads/onrails-preflight-*"), "");
});

test("AC-1195-5: /back invokes npm with the same commands, arguments and environment as legacy preflight on main", async (t) => {
  for (const marked of [false, true]) {
    await t.test(marked ? "marked read" : "unmarked", async () => {
      const { root, dir, env, run } = fixture();
      if (marked) assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
      const registry = "https://packages.example.invalid/";
      put(dir, ".npmrc", `registry=${registry}\n`);
      put(dir, "package.json", '{"packageManager":"npm@10.0.0"}');
      const npmEnv = Object.fromEntries([
        "PATH", "HOME", "USERPROFILE", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_TEMPLATE_DIR",
      ].map((name) => [name, env[name]]));
      const scratch = realpathSync.native(root);
      const bin = join(scratch, "bin");
      const checkoutBin = join(dir, "bin");
      mkdirSync(checkoutBin);
      const npmName = process.platform === "win32" ? "npm.exe" : "npm";
      put(bin, npmName, "");
      const npmFile = join(bin, npmName);
      chmodSync(npmFile, 0o755);
      Object.assign(npmEnv, { PATH: [checkoutBin, bin].join(delimiter), npm_config_cache: join(root, "npm-cache"),
        npm_config_logs_dir: join(root, "npm-logs"), NODE_OPTIONS: "--no-warnings", NODE_DEBUG: "test" });
      const capture = async (flag) => {
        const invocations = [];
        const fake = backSys({ env: npmEnv, answers: { ...HEALTHY, "npm --version": { ok: true, out: "10.0.0" } } });
        const npm = realSys({ env: npmEnv, start(cmd, args, opts) {
          assert.equal(opts.cwd === dir, marked);
          invocations.push({ cmd, args, env: opts.env });
          const answer = fake.run("npm", args, opts);
          const child = new EventEmitter();
          child.stdout = new EventEmitter();
          queueMicrotask(() => {
            child.stdout.emit("data", answer.out);
            child.emit("close", answer.ok ? 0 : 1);
          });
          return child;
        } });
        const result = await run({ flags: [flag, "--json"], system: {
          ...fake,
          run(cmd, args, opts) {
            return cmd === "npm" ? npm.run(cmd, args, opts) : fake.run(cmd, args, opts);
          },
        } });
        assert.equal(result.code, 0, result.output);
        return invocations;
      };
      const legacy = await capture("--record");
      const pick = marked ? [] : ["--location=global", `--registry=${registry}`];
      const expected = [
        ["config", "get", "registry", ...pick],
        ["view", "npm", "dist-tags.latest", "--prefer-online", "--fetch-retries=0", "--fetch-timeout=10000", ...pick],
        ...(marked ? [["--version"]] : []),
      ];
      assert.deepEqual(legacy.map(({ cmd, args }) => [basename(cmd, ".exe"), ...args]), expected.map((args) => ["npm", ...args]));
      // Spawn baseline from main at 97f386e6. Only the fixture's absolute paths depend on the machine.
      const { NODE_OPTIONS, NODE_DEBUG, ...mainEnv } = npmEnv;
      Object.assign(mainEnv, { COREPACK_ENV_FILE: "0" });
      if (process.platform === "win32") mainEnv.NoDefaultCurrentDirectoryInExePath = "1";
      if (!marked) Object.assign(mainEnv, { PATH: bin, GIT_CEILING_DIRECTORIES: scratch });
      const baseline = expected.map((args) => ({ cmd: npmFile, args, env: mainEnv }));
      assert.deepEqual(legacy, baseline);
      assert.deepEqual(await capture("--record-local"), [{ cmd: npmFile, args: ["config", "get", "cache", "logs-dir", "--logs-max=0", ...pick], env: mainEnv }, ...baseline]);
    });
  }
});

test("AC-1195-6: --record writes main's Environment line and fingerprint", async () => {
  const { dir, cache, run } = fixture();
  const result = await run({ flags: ["--record", "--json", "--tool", "other", "--model", "fixture-model", "--effort", "medium"],
    system: { platform: "linux" } });
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(result.output).fingerprint, "6d7e359d5d65");
  assert.equal(read(dir, "docs/state.md"),
    "# State\n\n- **Environment:** ok · checked 2026-11-25T22:10Z · other · fp 6d7e359d5d65 · model fixture-model · effort medium\n");
  assert.equal(existsSync(cache), false);
});
