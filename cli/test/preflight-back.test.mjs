import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { realSys } from "../../scripts/preflight-sys.mjs";
import { findCommand } from "../src/system.mjs";
import { back, backSys, fixture, links, seeded } from "./preflight-back-fixture.mjs";
import { spawn, spawnSync } from "./child.mjs";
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
  assert.match(closure, /before triage: add `Ended by \/back at <time, UTC>` to it/);
  assert.match(retro, /already has a retro for this run\. Start it in a background sub-agent/);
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
  const record = JSON.parse(read(cache, records[0]));
  assert.equal(record.version, 1);
  assert.equal(record.gitWriteVerified, true);
  assert.match(record.environment, /\*\*Environment:\*\* ok · checked/);
  const second = await run();
  assert.deepEqual(second.calls, []);
  assert.match(second.output, /Skipped the probes/);
});

test("AC-1132-1: the fixture uses the native platform and Windows ACL reader", async () => {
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
      configSeen.push(opts.config);
      for (const setting of opts.config ?? []) {
        assert.deepEqual(readdirSync(setting.slice("core.hooksPath=".length)), []);
      }
      const config = (opts.config ?? []).flatMap((value) => ["-c", value]);
      if (args[0] === "ls-remote") return fake.run(cmd, args, opts);
      const result = spawnSync("git", [...config, ...args], { cwd: opts.cwd, env: { ...env, ...opts.env }, encoding: "utf8", timeout: 5000 });
      return { ok: result.status === 0, out: result.stdout };
    },
  };
  git(dir, "remote", "add", "origin", "https://github.com/acme/app.git");
  const first = await run({ system });
  assert.equal(first.code, 0, first.output);
  assert.match(first.output, /made and deleted a temp branch/);
  assert.equal(read(dir, "docs/state.md"), "# State\n");
  assert.equal(git(dir, "diff", "HEAD", "--name-only"), "");
  assert.equal(configSeen.length, 6, "the Git and GitHub probes ran");
  const [setting] = configSeen[0];
  assert.match(setting, /^core\.hooksPath=.+/);
  assert.ok(!existsSync(setting.slice("core.hooksPath=".length)), "the hooks folder was removed");
  assert.deepEqual(configSeen, Array.from({ length: 6 }, () => [setting]));
  configSeen.length = 0;
  await run({ flags: ["--record-local"], system });
  assert.notEqual(configSeen[0][0], setting, "each run gets a new empty folder");

  const legacy = await run({ flags: ["--json"], system });
  assert.equal(JSON.parse(legacy.output).read, true);
  assert.equal(read(dir, "docs/state.md"), "hook ran\n", "legacy probes still run the hook");
});

test("/back reports Git as limited with no private hooks folder and saves no passing record", async () => {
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

test("AC-1132-1: /back keeps missing npm limited before the read and saves no passing record", links, async () => {
  const { root, cache, env, run } = fixture();
  const unresolvedPath = join(root, "unread-path");
  symlinkSync(unresolvedPath, unresolvedPath, "dir");
  const bin = join(root, "git-bin");
  mkdirSync(bin, { mode: 0o700 });
  symlinkSync(findCommand("git", { env }), join(bin, "git"), "file");
  const session = { ...env, PATH: [bin, unresolvedPath].join(delimiter) };
  const real = realSys({ env: session, start: spawn });
  const fake = backSys({ env: session });
  const result = await run({ flags: ["--record-local", "--json"], system: {
    ...fake,
    npmWritePaths: real.npmWritePaths,
    run(cmd, args, opts) {
      assert.notEqual(cmd, "npm", "npm config and view must follow successful discovery");
      if (cmd === "git" && args[0] !== "ls-remote") return real.run(cmd, args, opts);
      return fake.run(cmd, args, opts);
    },
  } });
  const { read, results } = JSON.parse(result.output);
  assert.equal(read, false);
  assert.equal(result.code, 0, result.output);
  assert.equal(results.find(({ id }) => id === "git").status, "ok", result.output);
  assert.equal(results.find(({ id }) => id === "registry").status, "limited");
  assert.equal(existsSync(cache), false);
});

test("AC-1132-1: /back blocks and saves no passing record when npm is missing after the read", links, async () => {
  const { root, cache, run } = fixture();
  const unresolvedPath = join(root, "unread-path");
  symlinkSync(unresolvedPath, unresolvedPath, "dir");
  const marked = await run({ flags: ["--mark-read"] });
  assert.equal(marked.code, 0, marked.output);
  const system = backSys({ env: { PATH: [dirname(process.execPath), unresolvedPath].join(delimiter) }, missing: ["npm"] });
  const result = await run({ flags: ["--record-local", "--json"], system });
  const { results } = JSON.parse(result.output);
  assert.equal(results.find(({ id }) => id === "git").status, "ok");
  assert.equal(results.find(({ id }) => id === "registry").status, "blocked");
  assert.equal(results.find(({ id }) => id === "registry").detail, "npm isn't installed");
  assert.equal(result.code, 1, result.output);
  for (const name of existsSync(cache) ? readdirSync(cache) : []) {
    assert.doesNotMatch(JSON.parse(read(cache, name)).environment, /Environment: ok/);
  }
});

test("AC-1132-1: /back passes the session's scoped registry and auth together to npm", async () => {
  const { run } = fixture();
  const registry = "https://default.example.invalid/";
  const env = {
    npm_config_registry: registry,
    "npm_config_@scope:registry": "https://scoped.example.invalid/",
    "npm_config_//scoped.example.invalid/:_authToken": "fixture-token",
  };
  const fake = backSys({ env });
  const probes = [];
  const result = await run({ system: {
    ...fake,
    run(cmd, args, opts) {
      if (cmd !== "npm") return fake.run(cmd, args, opts);
      const effective = { ...fake.env, ...opts.env };
      assert.deepEqual(Object.fromEntries(Object.keys(env).map((key) => [key, effective[key]])), env);
      assert.ok(args.every((arg) => !/^--(?:cache|logs-dir|registry)=/.test(arg)), args.join(" "));
      probes.push(args[0]);
      return { ok: true, out: args[0] === "config" ? registry : "12.0.0" };
    },
  } });
  assert.deepEqual(probes, ["config", "view"]);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /default\.example\.invalid answered/);
});

test("AC-1132-1: /back saves no passing record when an npm write path needs scratch and none is usable", async () => {
  const { root, dir, cache, run } = fixture();
  const base = join(root, "${USER}");
  put(base, "keep", "");
  const fake = backSys();
  const result = await run({ flags: ["--record-local", "--json"], bases: [base], system: {
    ...fake,
    npmWritePaths: () => ({ ok: true, out: JSON.stringify({ cache: join(dir, "npm-cache"), logs: null }) }),
    run(cmd, args, opts) {
      assert.notEqual(cmd, "npm", "the npm commands must wait for a verified write path");
      return fake.run(cmd, args, opts);
    },
  } });
  const { results } = JSON.parse(result.output);
  assert.equal(results.find(({ id }) => id === "git").status, "ok");
  assert.equal(results.find(({ id }) => id === "registry").status, "limited");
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

test("/back keeps the marked-read project npm config and defers its Playwright launch", async () => {
  const { dir, run } = fixture();
  assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
  put(dir, "package.json", '{"devDependencies":{"playwright":"1.0.0"}}');
  put(dir, "node_modules/playwright/package.json", "{}");
  const system = backSys();
  const result = await run({ flags: ["--record-local", "--json"], system });
  const report = JSON.parse(result.output);
  assert.equal(report.read, true);
  assert.equal(report.results.find(({ id }) => id === "browser").status, "limited");
  assert.ok(!system.calls.some((call) => call.startsWith("node ")));
  const npm = system.runs.filter(({ line }) => line.startsWith("npm "));
  assert.ok(npm.length && npm.every(({ cwd }) => cwd === dir));
});

test("/back defers a file remote in a marked-read checkout to build preflight", async () => {
  const { run } = fixture();
  assert.equal((await run({ flags: ["--mark-read", "--record-local"] })).code, 0);
  const system = backSys({ answers: {
    ...HEALTHY, "git remote get-url origin": { ok: true, out: "file:///repo.git" },
  } });
  const local = await run({ flags: ["--record-local", "--json"], system });
  const report = JSON.parse(local.output);
  assert.equal(report.read, true);
  assert.match(report.results.find(({ id }) => id === "github").detail, /checked during build preflight/);
  assert.equal(local.calls.some((call) => call.startsWith("git ls-remote")), false);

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
      const config = (opts.config ?? []).flatMap((value) => ["-c", value]);
      const result = spawnSync(cmd, [...config, ...args], {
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
      const configArgs = (opts.config ?? []).flatMap((value) => ["-c", value]);
      const result = spawnSync(cmd, [...configArgs, ...args], { cwd: opts.cwd, env, encoding: "utf8", timeout: 5000 });
      return { ok: result.status === 0, out: result.stdout };
    },
  };
  const result = await run({ system });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /made and deleted a temp symbolic ref/);
  assert.equal(git(dir, "diff", "--name-only"), "");
  assert.equal(git(dir, "for-each-ref", "refs/heads/onrails-preflight-*"), "");
});
