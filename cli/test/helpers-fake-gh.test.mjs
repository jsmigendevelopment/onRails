// #1468: a test that fakes gh never reaches the real gh. The "real gh" here is a sentinel that writes a marker file. It
// sits on PATH ahead of the system folders, so even a failing run of these tests never starts the machine's own gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "./child.mjs";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fake, fakeGh, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { fakes } from "./preflight-fakes.mjs";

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

// #1479: the other routes past a fake gh.

/** A script that loads `module`, whose safe-PATH preload resets PATH, then calls gh. It starts only a gh in ALLOWED. */
function importer(module) {
  const dir = tmp("onrails-importer-");
  put(dir, "ask.mjs", [
    `import { chmodSync, rmSync } from "node:fs";`,
    `import { dirname } from "node:path";`,
    `import { commandFor } from ${url("../../.agents/skills/ask/scripts/command-for.mjs")};`,
    // The fake is lost after the parent's checks, before the preload runs here.
    `if (process.env.LOSE === "remove") rmSync(process.env.LOSE_FILE);`,
    `if (process.env.LOSE === "chmod") chmodSync(process.env.LOSE_FILE, 0o644);`,
    `const { spawnSync } = await import(${url("./child.mjs")});`,
    `await import(${url(module)});`,
    `const how = commandFor("gh", ["api", "repos/acme/app"]);`,
    `if (how.why || !JSON.parse(process.env.ALLOWED).includes(dirname(how.file))) throw new Error(how.why ?? "not a test gh: " + how.file);`,
    `process.exit(spawnSync(how.file, how.args, { env: how.env, stdio: "inherit" }).status ?? 1);`,
  ].join("\n"));
  return join(dir, "ask.mjs");
}

// The sentinel stands in for a system folder, so it is still ahead of the machine's gh after the child resets PATH.
function runImporter(env, bin, real, module = "./child.mjs") {
  const extra = { ALLOWED: JSON.stringify([bin, real.bin]), ONRAILS_TEST_SYSTEM_DIRS: [real.bin, "/usr/bin", "/bin"].join(delimiter) };
  return spawnSync(process.execPath, [importer(module)], { cwd: tmp(), env: { ...env, ...extra }, encoding: "utf8", timeout: 10_000 });
}

function assertAnswered(r, real) {
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { from: "fake" });
  assert.equal(real.ran(), false, "the real gh ran");
}

test("AC-1479-1: WHEN the marker naming the fake is missing THEN the child loses the fake and the sentinel runs", unixOnly, () => {
  const real = sentinel();
  const dir = tmp();
  const { ONRAILS_TEST_FAKE_GH: _, ...env } = fakeGh(dir, API).env;
  const r = runImporter(env, join(dir, "bin"), real);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(real.ran(), true);
});

test("AC-1479-1: WHEN a child that imports child.mjs or helpers.mjs calls gh with a fake on its parent's PATH THEN the fake answers", unixOnly, () => {
  for (const module of ["./child.mjs", "./helpers.mjs"]) {
    const real = sentinel();
    const dir = tmp();
    assertAnswered(runImporter(fakeGh(dir, API).env, join(dir, "bin"), real, module), real);
  }
});

test("AC-1479-1: WHEN the fake is a stand-in made by fake() THEN the child keeps it too", unixOnly, () => {
  const real = sentinel();
  const bin = tmp();
  fake(bin, "gh", `#!/bin/sh\necho '{"from":"fake"}'\n`);
  assertAnswered(runImporter(safeEnv({}, { bins: [bin] }), bin, real), real);
});

test("AC-1479-1: WHEN the fake's folder is on the PATH but its gh is gone or can't run THEN the child fails, naming it", unixOnly, () => {
  for (const LOSE of ["remove", "chmod"]) {
    const real = sentinel();
    const dir = tmp();
    const bin = join(dir, "bin");
    const r = runImporter({ ...fakeGh(dir, API).env, LOSE, LOSE_FILE: join(bin, "gh") }, bin, real);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes(`fake gh is lost: ${bin}`), r.stderr);
    assert.equal(real.ran(), false);
  }
});

test("AC-1479-2: WHEN a hand-written gh stand-in is made inside a checkout THEN it throws, naming .git, unless it is a decoy", unixOnly, () => {
  const outer = tmp();
  folder(outer, ".git");
  const named = (error) => error.message.includes(join(outer, ".git")) && /would be skipped/.test(error.message);
  assert.throws(() => fake(join(outer, "a"), "gh", "#!/bin/sh\n"), named);
  assert.throws(() => fake(outer, "b/gh", "#!/bin/sh\n"), named);
  assert.throws(() => fakes(join(outer, "c"), ["gh"], tmp()), named);
  assert.equal(existsSync(join(outer, "a", "gh")), false);
  fake(join(outer, "d"), "gh", "#!/bin/sh\n", { decoy: true });
  fakes(join(outer, "e"), ["gh"], tmp(), { decoy: true });
  for (const name of ["d", "e"]) assert.equal(existsSync(join(outer, name, "gh")), true);
});

// A gh written without fake(): the call that makes the file names it, or takes it from a variable or a list.
const DIRECT = [
  /\b(?:put|writeFile|writeFileSync)\([^;\n]*["'`](?:bin\/)?gh["'`]\)\s*,/,
  /\bput\([^;\n(]*,\s*["'`](?:bin\/)?gh["'`]\s*,/,
  /\b(?:writeFileSync|chmodSync)\(\s*gh\b/,
  /for \(const [^\n]+ of \[[^\n]*["'`]gh["'`][^\n]*\) \{[^}]{0,200}?\b(?:put|writeFileSync|chmodSync)\(/,
  /\bgitRepo\([^;\n]*\bgh:/,
];
const writesGh = (text) => DIRECT.some((pattern) => pattern.test(text));
// The files that write a gh without fake(), each with its reason.
const EXCEPTIONS = {
  "helpers-fake-gh.test.mjs": "the sentinel, which plays the real gh",
  "helpers.mjs": "fakeGh() itself, which runs the check",
  "preflight-read-gate.test.mjs": "a gh the repo ships, there to be skipped",
};
// How many gh calls in each file plant one where scripts must skip it.
const DECOYS = {
  "agent-identity-lift.test.mjs": 1,
  "agent-identity.test.mjs": 2,
  "helpers-fake-gh.test.mjs": 2,
  "preflight-checkouts.test.mjs": 1,
  "preflight-layout.test.mjs": 1,
  "preflight-path.test.mjs": 2,
};

test("AC-1479-2: WHEN a test file writes its own gh THEN it goes through fake(), or is listed here with its reason", () => {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const files = readdirSync(here).filter((name) => name.endsWith(".mjs")).map((name) => [name, readFileSync(join(here, name), "utf8")]);
  assert.deepEqual(files.filter(([, text]) => writesGh(text)).map(([name]) => name).sort(), Object.keys(EXCEPTIONS).sort());
  const decoys = files.map(([name, text]) => [name, text.match(/\{ decoy: true \}\);/g)?.length]).filter(([, count]) => count);
  assert.deepEqual(Object.fromEntries(decoys), DECOYS);
});

test("AC-1479-2: WHEN a gh is written without fake() THEN the scan sees it", () => {
  const q = '"gh"';
  for (const line of [
    `put(bin, ${q}, body);`,
    `writeFileSync(join(bin, ${q}), body);`,
    `put(dir, "bin/gh", body);`,
    `writeFileSync(${"gh"}, body);`,
    `for (const name of [${q}, "npx"]) {\n  writeFileSync(join(bin, name), body);`,
    `for (const [name, body] of [[${q}, one], ["git", two]]) {\n  writeFileSync(join(bin, name), body);`,
    `const dir = gitRepo("", { ${"gh"}: body });`,
  ]) assert.equal(writesGh(line), true, line);
  assert.equal(writesGh(`fake(bin, ${q}, body);`), false);
});

test("AC-1479-3: WHEN the child's working folder holds the fake THEN fakeGh throws, naming the folder", unixOnly, () => {
  const outer = tmp();
  const dir = folder(outer, "fake");
  const link = join(tmp(), "link");
  symlinkSync(dir, link);
  for (const cwd of [outer, dir, join(dir, "bin"), link]) {
    assert.throws(() => fakeGh(dir, API, {}, { cwd }), (error) => error.message.includes(`working folder ${cwd} holds the fake gh`), cwd);
  }
});

test("AC-1479-3: WHEN the child's working folder is beside the fake THEN fakeGh builds and the fake answers", unixOnly, () => {
  const outer = tmp();
  const cwd = folder(outer, "work");
  const real = sentinel();
  assertAnswered(callGh(fakeGh(folder(outer, "fake"), API, {}, { cwd }).env, real, cwd), real);
});

test("AC-1479-3: WHEN a spawn's working folder holds the fake THEN the spawn throws and the sentinel never runs", unixOnly, () => {
  const real = sentinel();
  const dir = tmp();
  const { env } = fakeGh(dir, API);
  assert.throws(() => callGh(env, real, dir), (error) => error.message.includes(`working folder ${dir} holds the fake gh`));
  assert.equal(real.ran(), false);
});

test("AC-1479-4: WHEN another gh is put ahead of the fake after fakeGh returns THEN the spawn throws", unixOnly, () => {
  const real = sentinel();
  const { env } = fakeGh(tmp(), API);
  const [bin, ...rest] = env.PATH.split(delimiter);
  const args = [script(), "api", "repos/acme/app"];
  for (const parts of [[real.bin, bin, ...rest], ["tools", bin, real.bin, ...rest], [real.bin, ...rest]]) {
    const PATH = parts.join(delimiter);
    const options = { cwd: tmp(), env: { ...env, PATH, GIVEN_PATH: PATH }, timeout: 10_000 };
    for (const start of [spawnSync, spawn, execFileSync]) {
      assert.throws(() => start(process.execPath, args, options), /ahead of the fake gh/, `${start.name} ${PATH}`);
    }
  }
  assert.equal(real.ran(), false);
});

test("AC-1479-4: WHEN a folder without gh is put ahead of the fake, or no gh is left on PATH THEN the spawn goes ahead", unixOnly, () => {
  const real = sentinel();
  const { env } = fakeGh(tmp(), API);
  const [bin, ...rest] = env.PATH.split(delimiter);
  const PATH = [tmp(), bin, real.bin, ...rest].join(delimiter);
  assertAnswered(run({ ...env, PATH }, tmp(), "repos/acme/app"), real);
  const none = spawnSync(process.execPath, ["-e", ""], { env: { ...env, PATH: tmp() }, timeout: 10_000 });
  assert.equal(none.status, 0);
});
