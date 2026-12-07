// #1196: /back's npm probe reads npm's cache and logs-dir through npm's own launcher, and moves only a folder that is
// inside a checkout into a verified scratch folder. Otherwise npm runs as on main. No network: npm is a fake.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { repoLayout } from "../../.agents/skills/ask/scripts/preflight-layout.mjs";
import { checkRegistry } from "../../.agents/skills/ask/scripts/preflight-registry.mjs";
import { realSys } from "../../.agents/skills/ask/scripts/preflight-sys.mjs";
import { put, safePath, tmp } from "./helpers.mjs";
import { backSys, fixture } from "./preflight-back-fixture.mjs";
import { HEALTHY } from "./preflight-fakes.mjs";

const posixOnly = { skip: process.platform === "win32" && "the fake npm is a POSIX shell script" };
const DISCOVER = ["config", "get", "cache", "logs-dir", "--logs-max=0"];
const VIEW = ["view", "npm", "dist-tags.latest", "--prefer-online", "--fetch-retries=0", "--fetch-timeout=10000"];
const row = (output) => JSON.parse(output).results.find(({ id }) => id === "registry");
const under = (path, folder) => !relative(folder, path).startsWith("..");

/**
 * A fake npm that writes a debug log into its logs-dir on every run but --version and --logs-max=0, as npm 10 does. It
 * records its arguments, the two paths it uses, and every npm_config_* variable it got, in any casing.
 */
function npmScript(bin, rec) {
  put(bin, "npm", `#!/bin/sh
cache="\${npm_config_cache:-$HOME/.npm}"
logs="\${npm_config_logs_dir:-$cache/_logs}"
vars=$(env | LC_ALL=C sort | while IFS= read -r line; do case "$line" in [Nn][Pp][Mm]_[Cc][Oo][Nn][Ff][Ii][Gg]_*) printf '%s;' "$line";; esac; done)
printf '%s|%s|%s|%s\\n' "$*" "\${npm_config_cache-}" "\${npm_config_logs_dir-}" "$vars" >> "${rec}"
case " $* " in " --version "|*" --logs-max=0 "*) ;; *) mkdir -p "$logs" && : > "$logs/debug-0.log";; esac
case "$1" in
  config) case "$3" in cache) printf 'cache=%s\\nlogs-dir=%s\\n' "$cache" "$logs";; *) echo https://registry.example.invalid/;; esac;;
  view) echo 11.0.0;;
esac
`);
  chmodSync(join(bin, "npm"), 0o755);
}

/** The fixture's fake session, with npm started for real through preflight's own launcher code. */
function realNpm(env) {
  const fake = backSys({ env });
  const npm = realSys({ env });
  return { ...fake, run: (cmd, args, opts) => (cmd === "npm" ? npm.run(cmd, args, opts) : fake.run(cmd, args, opts)) };
}

test("AC-1196-1: WHEN npm's logs-dir resolves inside the checkout (npm_config_logs_dir) THEN preflight passes --logs-dir into a verified scratch folder, and no tracked file changes", posixOnly, async (t) => {
  for (const marked of [false, true]) {
    await t.test(marked ? "marked read" : "unmarked", async () => {
      const { root, dir, env, git, run } = fixture();
      if (marked) assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
      const bin = join(root, "bin");
      const rec = join(root, "npm-calls");
      npmScript(bin, rec);
      const inside = join(dir, "npm-logs");
      // No npm_config_* from the shell, so the only ones npm sees are the test's. Another casing of the same key goes too.
      const shell = Object.fromEntries(Object.entries(env).filter(([name]) => !name.toLowerCase().startsWith("npm_config_")));
      const npmEnv = { ...shell, PATH: safePath(bin), npm_config_logs_dir: inside, NPM_CONFIG_LOGS_DIR: inside };
      const result = await run({ flags: ["--record-local", "--json"], system: realNpm(npmEnv) });
      assert.equal(result.code, 0, result.output);
      assert.equal(row(result.output).status, "ok", row(result.output).detail);
      assert.equal(existsSync(inside), false, "no log was written into the checkout");
      assert.equal(git(dir, "status", "--porcelain", "--untracked-files=all"), "");
      const calls = readFileSync(rec, "utf8").trim().split("\n").map((line) => line.split("|"));
      const given = `NPM_CONFIG_LOGS_DIR=${inside};npm_config_logs_dir=${inside};`;
      assert.deepEqual(calls[0], [DISCOVER.join(" ") + (marked ? "" : " --location=global"), "", inside, given]);
      const moved = calls.slice(1).filter(([args]) => args.startsWith("config get registry") || args.startsWith("view "));
      assert.equal(moved.length, 2);
      for (const [args, cache, logs, vars] of moved) {
        // The exact environment npm got: one key, set to the scratch folder, and no other casing of it.
        assert.equal(vars, `npm_config_logs_dir=${logs};`, args);
        assert.equal(cache, "", `${args}: the cache outside the repo stays as it was`);
        assert.equal(logs.endsWith("logs-dir"), true, args);
        assert.ok(under(logs, root) && !under(logs, dir), `${args}: ${logs} is outside the checkout`);
        assert.equal(existsSync(dirname(logs)), false, `${args}: the scratch folder is gone after the run`);
      }
    });
  }
});

/** Captures every npm start, with its file, arguments and environment, through preflight's real command lookup. */
async function captureNpm(run, env, answers, flag) {
  const invocations = [];
  const fake = backSys({ env, answers: { ...HEALTHY, ...answers } });
  const npm = realSys({ env, start(cmd, args, opts) {
    invocations.push({ cmd, args, env: opts.env });
    const answer = fake.run("npm", args, opts);
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
    queueMicrotask(() => { child.stdout.emit("data", answer.out); child.emit("close", answer.ok ? 0 : 1); });
    return child;
  } });
  const result = await run({ flags: [flag, "--json"], system: { ...fake, run: (cmd, args, opts) => (cmd === "npm" ? npm.run(cmd, args, opts) : fake.run(cmd, args, opts)) } });
  assert.equal(result.code, 0, result.output);
  assert.equal(row(result.output).status, "ok", row(result.output).detail);
  return invocations;
}

test("AC-1196-2: WHEN npm's cache and logs-dir are outside every checkout THEN npm's commands, arguments and environment equal main's", async (t) => {
  for (const marked of [false, true]) {
    await t.test(marked ? "marked read" : "unmarked", async () => {
      const { root, dir, env, git, run } = fixture();
      git(dir, "worktree", "add", "--quiet", join(root, "linked"));
      if (marked) assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
      const bin = join(root, "bin");
      put(bin, "npm", "");
      chmodSync(join(bin, "npm"), 0o755);
      const npmEnv = { ...env, PATH: safePath(bin), npm_config_cache: join(root, "npm-cache"), npm_config_logs_dir: join(root, "npm-logs") };
      const answers = { "npm config get cache logs-dir": { ok: true, out: `cache=${join(root, "npm-cache")}\nlogs-dir=${join(root, "npm-logs")}` } };
      // --record runs main's legacy probe, which this change leaves as it was (AC-1195-6 pins it to main's bytes).
      const legacy = await captureNpm(run, npmEnv, answers, "--record");
      const local = await captureNpm(run, npmEnv, answers, "--record-local");
      const pick = marked ? [] : ["--location=global"];
      assert.deepEqual(local[0], { ...legacy[0], args: [...DISCOVER, ...pick] }, "the read starts the same npm with main's environment");
      assert.deepEqual(local.slice(1), legacy);
      assert.deepEqual(legacy.slice(0, 2).map(({ args }) => args), [["config", "get", "registry", ...pick], [...VIEW, ...pick]]);
    });
  }
});

/** The fixture's fake session, where npm is gone from its nth start on. */
function npmGoneAt(n) {
  const system = backSys();
  const npm = [];
  return { ...system, npm, run(cmd, args, opts) {
    if (cmd === "npm") npm.push(args);
    return cmd === "npm" && npm.length >= n ? null : system.run(cmd, args, opts);
  } };
}

for (const [n, when] of [[1, "before config discovery"], [2, "between config discovery and npm config get registry"], [3, "after npm config get registry, before npm view"]]) {
  test(`AC-1196-5: WHEN npm is missing in local mode ${when} THEN the registry row is limited, carries recordable: false, and no passing record is saved`, async (t) => {
    for (const marked of [false, true]) {
      await t.test(marked ? "marked read" : "unmarked", async () => {
        const { run } = fixture();
        if (marked) assert.equal((await run({ flags: ["--mark-read"] })).code, 0);
        const system = npmGoneAt(n);
        const result = await run({ flags: ["--record-local", "--json"], system });
        assert.equal(result.code, 0, result.output);
        const report = JSON.parse(result.output);
        assert.equal(report.results.find(({ id }) => id === "git").status, "ok", "Git passes");
        assert.equal(row(result.output).status, "limited");
        assert.equal(row(result.output).recordable, false);
        assert.equal(system.npm.length, n);
        const again = await run({ flags: ["--record-local", "--if-changed", "--json"] });
        assert.notEqual(JSON.parse(again.output).skipped, true, "no passing record to skip on");
        assert.ok(again.calls.some((line) => line.startsWith("npm config get registry")));
      });
    }
  });
}

/** AC-1196-6's fixture: a session that starts npm only, and rejects any other command. Records each npm start. */
function npmOnly(answers = {}, env = {}) {
  const runs = [];
  return { env, platform: process.platform, runs, has: () => true, run(cmd, args = [], opts = {}) {
    if (cmd !== "npm") return Promise.reject(new Error(`the registry fixture runs only npm, not ${cmd}`));
    runs.push({ args, env: opts.env });
    const line = args.join(" ");
    const key = Object.keys(answers).filter((start) => line.startsWith(start)).sort((a, b) => b.length - a.length)[0];
    return Promise.resolve(typeof answers[key] === "function" ? answers[key](opts) : answers[key] ?? { ok: true, out: "" });
  } };
}

const OK = { "config get registry": { ok: true, out: "https://registry.example.invalid/" }, view: { ok: true, out: "11.0.0" } };
const where = (cache, logs) => ({ "config get cache": { ok: true, out: `cache=${cache}\nlogs-dir=${logs}` } });
/** A marked-read repo in local mode, with a scratch base outside it, as /back's probe gets it. */
function local() {
  const { root, dir, git } = fixture();
  const base = tmp("onrails-npm-scratch-");
  return { root, dir, git, base, safe: { read: true, local: true, layout: repoLayout(dir), away: { cwd: base } } };
}

test("AC-1196-6: WHEN direct registry tests run THEN the fixture rejects any command other than npm", async () => {
  const sys = npmOnly({ ...OK, ...where("/npm-home/.npm", "/npm-home/.npm/_logs") });
  for (const cmd of ["git", "node", "pnpm", "gh"]) await assert.rejects(sys.run(cmd, ["--version"]), /runs only npm/);
  const { dir, safe } = local();
  assert.deepEqual(await checkRegistry(dir, "claude", sys, "npm", safe), { status: "ok", detail: "registry.example.invalid answered" });
  assert.deepEqual(sys.runs.map(({ args }) => args), [DISCOVER, ["config", "get", "registry"], VIEW]);
});

test("a cache inside another worktree moves into the scratch folder, and only the cache does", async () => {
  const { root, dir, git, base, safe } = local();
  git(dir, "worktree", "add", "--quiet", join(root, "linked"));
  safe.layout = repoLayout(dir);
  const sys = npmOnly({ ...OK, ...where(join(root, "linked", "not-made", ".npm"), join(root, "logs")) });
  assert.equal((await checkRegistry(dir, "claude", sys, "npm", safe)).status, "ok");
  for (const { env } of sys.runs.slice(1)) {
    assert.deepEqual(Object.keys(env), ["npm_config_cache"]);
    assert.ok(under(env.npm_config_cache, base), env.npm_config_cache);
  }
});

test("an unreadable read, a relative path or a missing value counts as inside, and both folders move", async () => {
  for (const out of ["", "cache=.npm\nlogs-dir=/npm-home/_logs", "logs-dir=/npm-home/_logs", "npm error code E500"]) {
    const { dir, base, safe } = local();
    const sys = npmOnly({ ...OK, "config get cache": { ok: !out.startsWith("npm error"), out } });
    assert.equal((await checkRegistry(dir, "claude", sys, "npm", safe)).status, "ok", out);
    const { env } = sys.runs[1];
    if (out.startsWith("cache=") || out.startsWith("logs-dir=")) assert.ok(under(env.npm_config_cache, base), out);
    else assert.deepEqual(Object.keys(env).sort(), ["npm_config_cache", "npm_config_logs_dir"], out);
  }
});

test("every spelling npm reads of a moved setting is cleared, so the scratch folder is the one npm uses", async () => {
  const { dir, safe } = local();
  const sys = npmOnly({ ...OK, ...where("/npm-home/.npm", join(dir, "logs")) }, { NPM_CONFIG_LOGS_DIR: join(dir, "a"), "npm_config_logs-dir": join(dir, "b"), npm_config_cache: "/npm-home/.npm" });
  assert.equal((await checkRegistry(dir, "claude", sys, "npm", safe)).status, "ok");
  const { env } = sys.runs[1];
  assert.deepEqual(Object.keys(env).sort(), ["NPM_CONFIG_LOGS_DIR", "npm_config_logs-dir", "npm_config_logs_dir"].sort());
  assert.equal(env.NPM_CONFIG_LOGS_DIR, undefined);
  assert.equal(env["npm_config_logs-dir"], undefined);
  assert.equal(env.npm_config_logs_dir.endsWith("logs-dir"), true);
});

test("with no scratch folder to move a folder inside the repo into, the row is limited and no registry command runs", async () => {
  const { dir, safe } = local();
  const sys = npmOnly({ ...OK, ...where(join(dir, ".npm"), join(dir, ".npm", "_logs")) });
  const r = await checkRegistry(dir, "claude", sys, "npm", { ...safe, away: null });
  assert.deepEqual([r.status, r.recordable], ["limited", false]);
  assert.match(r.detail, /no scratch folder outside it/);
  assert.deepEqual(sys.runs.map(({ args }) => args), [DISCOVER]);
});

test("a scratch folder replaced during the check stops the next npm command, and the row is limited", async () => {
  const { dir, safe } = local();
  const swap = ({ env }) => {
    const folder = dirname(env.npm_config_logs_dir);
    // Renamed, not removed, so the new folder can't get the old one's inode number back.
    renameSync(folder, `${folder}-held`);
    mkdirSync(folder);
    return OK["config get registry"];
  };
  const sys = npmOnly({ ...OK, "config get registry": swap, ...where("/npm-home/.npm", join(dir, "logs")) });
  const r = await checkRegistry(dir, "claude", sys, "npm", safe);
  assert.deepEqual([r.status, r.recordable], ["limited", false]);
  assert.match(r.detail, /scratch folder changed/);
  assert.equal(sys.runs.length, 2, "npm view never ran");
});

test("legacy preflight (not local mode) runs no config read", async () => {
  const { dir, safe } = local();
  const sys = npmOnly(OK);
  assert.equal((await checkRegistry(dir, "claude", sys, "npm", { ...safe, local: false })).status, "ok");
  assert.deepEqual(sys.runs.map(({ args }) => args), [["config", "get", "registry"], VIEW]);
});
