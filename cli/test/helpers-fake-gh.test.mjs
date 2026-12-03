// #1468: a test that fakes gh never reaches the real gh. The "real gh" here is a sentinel that writes a marker file. It
// sits on PATH ahead of the system folders, so even a failing run of these tests never starts the machine's own gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { chmodSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { fakeGh, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const API = { "repos/acme/app": { from: "fake" } };
const url = (path) => JSON.stringify(new URL(path, import.meta.url).href);

/** A sentinel "real gh" in its own folder; `ran()` says whether anything started it. */
function sentinel() {
  const bin = tmp("onrails-real-gh-");
  const marker = join(bin, "ran");
  put(bin, "gh", `#!/bin/sh\necho ran >> '${marker}'\necho '{"from":"real"}'\n`);
  chmodSync(join(bin, "gh"), 0o755);
  return { bin, ran: () => existsSync(marker) };
}

// The script under test starts gh the way the kit's scripts do, through command-for.mjs. child.mjs loads the safe-PATH
// preload, which replaces PATH, so the script puts its own back. It starts a gh only from its first two PATH folders
// (the fake's and the sentinel's), so a broken test here never reaches the machine's gh.
function script() {
  const dir = tmp("onrails-script-");
  put(dir, "ask.mjs", [
    `import { delimiter, dirname } from "node:path";`,
    `import { commandFor } from ${url("../../.agents/skills/ask/scripts/command-for.mjs")};`,
    `const { spawnSync } = await import(${url("./child.mjs")});`,
    `const PATH = process.env.GIVEN_PATH;`,
    `process.env.PATH = PATH;`,
    `const how = commandFor("gh", process.argv.slice(2));`,
    `if (how.why || !PATH.split(delimiter).slice(0, 2).includes(dirname(how.file))) throw new Error(how.why ?? "not a test gh: " + how.file);`,
    `const r = spawnSync(how.file, how.args, { env: how.env, stdio: "inherit" });`,
    `process.exit(r.status ?? 1);`,
  ].join("\n"));
  return join(dir, "ask.mjs");
}

const run = (env, cwd, path) => spawnSync(process.execPath, [script(), "api", path], { cwd, env: { ...env, GIVEN_PATH: env.PATH }, encoding: "utf8", timeout: 10_000 });

/** Runs the script in cwd, with the sentinel on PATH right behind env's first folder (the fake's). */
function callGh(env, real, cwd, path = "repos/acme/app") {
  const [first, ...rest] = env.PATH.split(delimiter);
  const PATH = [first, real.bin, ...rest].join(delimiter);
  return run({ ...env, PATH }, cwd, path);
}

/** Builds a fake in dir and, if it builds, calls gh from cwd. Returns what was thrown. */
function buildAndCall(dir, real, cwd) {
  try {
    callGh(fakeGh(dir, API).env, real, cwd);
  } catch (error) {
    return error;
  }
}

function assertRefused(dir, checkout, cwd) {
  const real = sentinel();
  const error = buildAndCall(dir, real, cwd);
  assert.equal(real.ran(), false, "the real gh ran");
  assert.ok(error?.message.includes(join(checkout, ".git")), `names the .git folder: ${error?.message}`);
  assert.match(error.message, /fake gh would be skipped/);
}

const folder = (...parts) => {
  const dir = join(...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
};

test("AC-2: WHEN only the sentinel is on PATH THEN it runs and leaves its marker", unixOnly, () => {
  const real = sentinel();
  const r = run(safeEnv({}, { bins: [real.bin] }), tmp(), "repos/acme/app");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(real.ran(), true);
});

test("AC-1: WHEN an empty .git folder is above the fake THEN fakeGh throws, naming it", unixOnly, () => {
  const outer = tmp();
  folder(outer, ".git");
  assertRefused(folder(outer, "fake"), outer, folder(outer, "work"));
});

test("AC-1: WHEN the fake's own folder holds .git THEN fakeGh throws, naming it", unixOnly, () => {
  const dir = tmp();
  folder(dir, ".git");
  assertRefused(dir, dir, dir);
});

test("AC-1: WHEN the .git above the fake is a file, as in a linked worktree THEN fakeGh throws", unixOnly, () => {
  const outer = tmp();
  put(outer, ".git", "gitdir: elsewhere\n");
  assertRefused(folder(outer, "fake"), outer, folder(outer, "work"));
});

test("AC-1: WHEN a link leads the fake's folder into a checkout THEN fakeGh throws, naming the real .git", unixOnly, () => {
  const outer = tmp();
  folder(outer, ".git");
  const link = join(tmp(), "link");
  symlinkSync(folder(outer, "fake"), link);
  assertRefused(link, outer, folder(outer, "work"));
});

test("AC-1: WHEN .git is beside the fake's folder, not above it THEN the fake answers", unixOnly, () => {
  const outer = tmp();
  folder(outer, "other", ".git");
  const real = sentinel();
  const r = callGh(fakeGh(folder(outer, "fake"), API).env, real, join(outer, "other"));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { from: "fake" });
  assert.equal(real.ran(), false);
});

test("AC-2: WHEN a script under test calls gh with a real gh behind the fake THEN the fake answers and the real one never runs", unixOnly, () => {
  const real = sentinel();
  const gh = fakeGh(tmp(), API);
  const r = callGh(gh.env, real, tmp());
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { from: "fake" });
  assert.equal(gh.calls(), "api repos/acme/app\n");
  assert.equal(real.ran(), false);
});

test("AC-2: WHEN a PATH given to fakeGh puts another gh, or a relative folder, ahead of the fake THEN it throws", unixOnly, () => {
  const real = sentinel();
  for (const ahead of [real.bin, "tools", ""]) {
    const dir = tmp();
    const PATH = [ahead, join(dir, "bin"), safeEnv().PATH].join(delimiter);
    // An empty item is refused by checkPath() first, in its own words.
    assert.throws(() => fakeGh(dir, API, { PATH }), ahead ? /ahead of the fake gh/ : /an empty item/, JSON.stringify(ahead));
  }
  assert.equal(real.ran(), false);
});

test("AC-2: WHEN a PATH given to fakeGh puts another gh behind the fake THEN it builds", unixOnly, () => {
  const real = sentinel();
  const dir = tmp();
  const gh = fakeGh(dir, API, { PATH: [join(dir, "bin"), real.bin, safeEnv().PATH].join(delimiter) });
  assert.equal(gh.env.PATH.split(delimiter)[0], join(dir, "bin"));
});

test("AC-2b: WHEN a call the fake doesn't answer is made THEN it fails with a 404 and the real gh never runs", unixOnly, () => {
  const real = sentinel();
  const r = callGh(fakeGh(tmp(), API).env, real, tmp(), "repos/acme/other");
  assert.equal(r.status, 1);
  assert.equal(r.stderr, "gh: Not Found (HTTP 404)\n");
  assert.equal(r.stdout, "");
  assert.equal(real.ran(), false);
});
