import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { realSys } from "../../.agents/skills/ask/scripts/preflight-sys.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { backSys, fixture } from "./preflight-back-fixture.mjs";
import { HEALTHY, PLAYWRIGHT } from "./preflight-fakes.mjs";

// Feed a fake command's answer back through realSys's command lookup and launch.
function childAnswer(answer) {
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
  queueMicrotask(() => {
    child.stdout.emit("data", answer.out);
    child.emit("close", answer.ok ? 0 : 1);
  });
  return child;
}

test("/back launches installed Playwright from the marked-read checkout", async () => {
  const { dir, run } = fixture();
  assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
  for (const [path, contents] of Object.entries(PLAYWRIGHT)) put(dir, path, contents);
  const fake = backSys();
  const node = realSys({ env: safeEnv() });
  const result = await run({ flags: ["--record-local", "--json"], system: {
    ...fake,
    run: (cmd, args, opts) => cmd === "node" ? node.run(cmd, args, opts) : fake.run(cmd, args, opts),
  } });
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(result.output).results.find(({ id }) => id === "browser").status, "ok");
  assert.ok(existsSync(join(dir, "loaded")), "Playwright loaded from the checkout");
});

test("/back warns when Actions is enabled on a marked-read checkout", async () => {
  const { dir, run } = fixture();
  assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
  const permissions = "gh api repos/acme/app/actions/permissions";
  const system = backSys({ answers: { ...HEALTHY, [permissions]: { ok: true, out: '{"enabled":true}' } } });
  const result = await run({ flags: ["--record-local", "--json"], system });
  assert.equal(result.code, 0, result.output);
  assert.ok(JSON.parse(result.output).warnings.some((warning) => warning.includes("GitHub Actions, which is on for acme/app")));
  assert.equal(system.runs.find(({ line }) => line === permissions).cwd, dir);
});

test("/back finds Go only in the marked-read checkout's .tools/go/bin and preserves its PATH", async () => {
  const { dir, run } = fixture();
  assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
  put(dir, "go.mod", "module example.test/probe\n\ngo 1.26\n");
  const bin = join(dir, ".tools", "go", "bin");
  const name = process.platform === "win32" ? "go.exe" : "go";
  put(bin, name, "");
  const executable = join(bin, name);
  chmodSync(executable, 0o755);
  const env = safeEnv({ PATH: bin });
  const fake = backSys({ env, answers: { ...HEALTHY, "go version": { ok: true, out: "go version go1.26.0" } } });
  const go = realSys({ env, start(file, args, opts) {
    assert.equal(file, executable);
    assert.equal(opts.env.PATH, bin);
    assert.equal(opts.env.GOTOOLCHAIN, "local");
    return childAnswer(fake.run("go", args, opts));
  } });
  const result = await run({ flags: ["--record-local", "--json"], system: {
    ...fake,
    run: (cmd, args, opts) => cmd === "go" ? go.run(cmd, args, opts) : fake.run(cmd, args, opts),
  } });
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(result.output).results.find(({ id }) => id === "go").status, "ok");
  assert.ok(fake.calls.includes("go version"));
  assert.ok(fake.calls.some((call) => call.startsWith("go list -m -versions ")));
});

test("/back passes origin for an SSH remote through a Windows git.cmd shim", async () => {
  const { dir, run } = fixture();
  assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
  const bin = realpathSync.native(tmp("onrails-git-shim-"));
  const shim = join(bin, "git.cmd");
  put(bin, "git.cmd", "");
  const env = safeEnv({ PATH: bin, PATHEXT: ".CMD", ComSpec: "C:\\Windows\\System32\\cmd.exe", GIT_SSH_COMMAND: "fixture-ssh" });
  const fake = backSys({ env, answers: {
    ...HEALTHY, "git remote get-url origin": { ok: true, out: "git@github.com:acme/app.git" },
  } });
  const git = realSys({ platform: "win32", env, start(file, args, opts) {
    assert.equal(file, env.ComSpec);
    const prefix = `""${shim}" `;
    assert.ok(args[4].startsWith(prefix));
    const words = args[4].slice(prefix.length, -1).split(" ");
    return childAnswer(fake.run("git", words, opts));
  } });
  const result = await run({ flags: ["--record-local", "--json"], system: {
    ...fake, platform: "win32",
    run: (cmd, args, opts) => cmd === "git" ? git.run(cmd, args, opts) : fake.run(cmd, args, opts),
  } });
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(result.output).results.find(({ id }) => id === "github").status, "ok");
  const remote = fake.runs.find(({ line }) => line.startsWith("git ls-remote "));
  assert.equal(remote.line, "git ls-remote --heads origin");
  assert.equal(remote.cwd, dir);
  assert.equal(remote.env.GIT_SSH_COMMAND, env.GIT_SSH_COMMAND);
});

test("/back skips Git ref writes when Git ignores the hooks override", async () => {
  const { cache, run } = fixture();
  assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
  const fake = backSys();
  const result = await run({ flags: ["--record-local", "--json"], system: {
    ...fake,
    run(cmd, args, opts) {
      if (cmd !== "git" || args[0] !== "config") return fake.run(cmd, args, opts);
      assert.equal(opts.env.GIT_CONFIG_KEY_0, "core.hooksPath");
      return fake.run(cmd, args, { ...opts, env: {} });
    },
  } });
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(result.output).results.find(({ id }) => id === "git").status, "limited");
  assert.ok(fake.calls.includes("git config --get core.hooksPath"));
  assert.ok(fake.calls.every((call) => !/^git (branch|symbolic-ref|update-ref)\b/.test(call)));
  assert.equal(existsSync(cache), false);
});
