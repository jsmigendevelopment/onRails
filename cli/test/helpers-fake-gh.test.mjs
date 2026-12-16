// #1468: a test that fakes gh never reaches the real gh. The "real gh" here is a sentinel that writes a marker file. It
// sits on PATH ahead of the system folders, so even a failing run of these tests never starts the machine's own gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "./child.mjs";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fake, fakeGh, nodeOnly, put,safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { fakes } from "./preflight-fakes.mjs";

const API = { "repos/acme/app": { from: "fake" } };
const url = (path) => JSON.stringify(new URL(path, import.meta.url).href);

/** A sentinel "real gh" in its own folder; `ran()` says whether anything started it. */
function sentinel() {
  const bin = tmp("onrails-real-gh-");
  const marker = join(bin, "ran");
  fake(bin, "gh", `#!/bin/sh\necho ran >> '${marker}'\necho '{"from":"real"}'\n`, { decoy: true });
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
    // What the preload finds, set here so the parent's checks don't answer for it.
    `if (process.env.POINT) process.env.ONRAILS_TEST_FAKE_GH = process.env.POINT;`,
    `if (process.env.PLANT) process.env.PATH = process.env.PLANT;`,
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

test("AC-1479-1: WHEN the marker naming the fake is deleted THEN the child knows the fake by its proof and it answers", unixOnly, () => {
  const real = sentinel();
  const dir = tmp();
  const { ONRAILS_TEST_FAKE_GH: _, ...env } = fakeGh(dir, API).env;
  assertAnswered(runImporter(env, join(dir, "bin"), real), real);
});

test("AC-1479-1: WHEN a hand-built env without the marker holds a fake() stand-in THEN the stand-in answers", unixOnly, () => {
  const real = sentinel();
  const bin = tmp();
  fake(bin, "gh", `#!/bin/sh\necho '{"from":"fake"}'\n`);
  // The shell's variables and the safe PATH, put together by hand: safeEnv() with no bins sets no marker.
  const env = { ...safeEnv(), PATH: bin + delimiter + safeEnv().PATH };
  assertAnswered(runImporter(env, bin, real), real);
});

test("AC-1479-1: WHEN the marker is emptied THEN the fake answers", unixOnly, () => {
  const real = sentinel();
  const dir = tmp();
  const env = { ...fakeGh(dir, API).env, ONRAILS_TEST_FAKE_GH: "" };
  assertAnswered(runImporter(env, join(dir, "bin"), real), real);
});

test("AC-1479-1: WHEN the marker points elsewhere THEN the child, or a spawn with such an env, fails naming the fake", unixOnly, () => {
  const real = sentinel();
  const dir = tmp();
  const bin = join(dir, "bin");
  const { env } = fakeGh(dir, API);
  const named = `"${bin}" on the child's PATH is ahead of the fake gh`;
  const r = runImporter({ ...env, POINT: tmp() }, bin, real);
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes(named), r.stderr);
  assert.throws(() => runImporter({ ...env, ONRAILS_TEST_FAKE_GH: tmp() }, bin, real), (error) => error.message === named);
  assert.equal(real.ran(), false);
});

test("AC-1479-1: WHEN the marker names a folder whose gh has no matching proof THEN the child fails, naming it", unixOnly, () => {
  for (const proof of [null, "forged"]) {
    const [other, real] = [sentinel(), sentinel()];
    if (proof) put(other.bin, ".onrails-fake-gh", proof);
    else rmSync(join(other.bin, ".onrails-fake-gh"));
    const r = runImporter({ ...safeEnv(), PLANT: other.bin + delimiter + safeEnv().PATH, POINT: other.bin }, other.bin, real);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes(`fake gh is lost: ${other.bin}`), r.stderr);
    assert.deepEqual([other.ran(), real.ran()], [false, false]);
  }
});

test("AC-1479-4: WHEN extra names the marker, even empty, THEN fakeGh throws", unixOnly, () => {
  const real = sentinel();
  for (const value of [undefined, ""]) {
    const dir = tmp();
    const PATH = [real.bin, join(dir, "bin"), safeEnv().PATH].join(delimiter);
    assert.throws(() => fakeGh(dir, API, { ONRAILS_TEST_FAKE_GH: value, PATH }), /extra can't name it/, JSON.stringify(value));
  }
  assert.equal(real.ran(), false);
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
  "helpers-fake-gh.test.mjs": "a gh with no proof, for the spawn check to refuse",
  "helpers.mjs": "fakeGh() itself, which runs the check",
};
// How many gh calls in each file plant one where scripts must skip it.
const DECOYS = {
  "agent-identity-lift.test.mjs": 1,
  "agent-identity.test.mjs": 2, // One is also what that file's outside symlink points to.
  "helpers-fake-gh.test.mjs": 4,
  "preflight-checkouts.test.mjs": 1,
  "preflight-layout.test.mjs": 1,
  "preflight-path.test.mjs": 2,
  "preflight-read-gate.test.mjs": 1,
  "trust.test.mjs": 1, // The checkout's own git or gh, which a PATH symlink points to.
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

test("AC-1479-2: WHEN a gh made by copyFileSync or symlinkSync is on a spawn's PATH THEN the spawn throws, naming it", unixOnly, () => {
  const source = tmp();
  const marker = join(source, "ran");
  put(source, "gh", `#!/bin/sh\necho ran >> '${marker}'\n`);
  chmodSync(join(source, "gh"), 0o755);
  for (const make of [copyFileSync, symlinkSync]) {
    const bin = tmp();
    make(join(source, "gh"), join(bin, "gh"));
    const env = safeEnv({ PATH: bin + delimiter + safeEnv().PATH });
    assert.throws(() => spawnSync(process.execPath, ["-e", ""], { env }), (error) => error.message.startsWith(`${join(bin, "gh")} on the child's PATH`), make.name);
  }
  assert.equal(existsSync(marker), false);
});

test("AC-1479-2: WHEN a decoy's gh is replaced by another THEN the spawn throws, naming it", unixOnly, () => {
  const bin = tmp();
  fake(bin, "gh", "#!/bin/sh\nexit 0\n", { decoy: true });
  const env = safeEnv({ PATH: bin + delimiter + safeEnv().PATH });
  const start = () => spawnSync(process.execPath, ["-e", ""], { env, timeout: 10_000 });
  assert.equal(start().status, 0, "the decoy itself is allowed");
  put(bin, "gh", "#!/bin/sh\nexit 1\n");
  assert.throws(start, (error) => error.message.startsWith(`${join(bin, "gh")} on the child's PATH`));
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

// Spawns script() from a driver whose run temp folder, set by its copy of node, is base/run: base/outside is outside it.
function spawnOutside({ marker, decoy, fakeless } = {}) {
  const base = tmp();
  const outside = folder(base, "outside");
  const ran = join(outside, "ran");
  put(outside, "gh", `#!/bin/sh\necho ran >> '${ran}'\necho '{"from":"real"}'\n`);
  chmodSync(join(outside, "gh"), 0o755);
  const { env } = fakeless ? { env: safeEnv() } : fakeGh(tmp(), API);
  const cwd = decoy ? sentinel().bin : tmp(); // sentinel() is a decoy; in the child's cwd, scripts skip it.
  const PATH = [...(decoy ? [cwd] : []), outside, env.PATH].join(delimiter);
  const ONRAILS_TEST_NODE = join(nodeOnly(folder(base, "run", "node")), basename(process.execPath));
  const child = { ...env, PATH, GIVEN_PATH: PATH, ONRAILS_TEST_NODE };
  marker?.(child, outside);
  put(base, "driver.mjs", [
    `const { spawnSync } = await import(${url("./child.mjs")});`,
    `const [args, { env, ...options }] = JSON.parse(process.env.SPAWN);`,
    `try { console.log(spawnSync(process.execPath, args, { ...options, env }).status); } catch (error) { console.log(error.message); }`,
  ].join("\n"));
  const SPAWN = JSON.stringify([[script(), "api", "repos/acme/app"], { cwd, env: child, timeout: 10_000 }]);
  const r = spawnSync(process.execPath, [join(base, "driver.mjs")], { env: { ...safeEnv(), ONRAILS_TEST_NODE, SPAWN }, encoding: "utf8", timeout: 20_000 });
  return { said: r.stdout.trim(), refusal: `"${outside}" on the child's PATH is ahead of the fake gh`, ran: existsSync(ran) };
}

const MARKERS = {
  "R4c, deleted": (env) => delete env.ONRAILS_TEST_FAKE_GH,
  "R4d, pointed at the other gh": (env, outside) => (env.ONRAILS_TEST_FAKE_GH = outside),
  "R4e, emptied": (env) => (env.ONRAILS_TEST_FAKE_GH = ""),
};

for (const [name, marker] of Object.entries(MARKERS)) {
  test(`AC-1479-4: WHEN a gh outside temp is ahead of the fake and the marker is ${name} THEN the spawn throws`, unixOnly, () => {
    const { said, refusal, ran } = spawnOutside({ marker });
    assert.deepEqual([said, ran], [refusal, false]);
  });
}

test("AC-1479-4: WHEN a decoy is ahead of a gh outside temp and the fake THEN the spawn throws, naming the outside gh", unixOnly, () => {
  for (const [name, marker] of Object.entries(MARKERS)) {
    const { said, refusal, ran } = spawnOutside({ marker, decoy: true });
    assert.deepEqual([said, ran], [refusal, false], name);
  }
});

test("AC-1479-4: WHEN the env holds no fake THEN a gh outside temp is spawned as before", unixOnly, () => {
  const { said, ran } = spawnOutside({ fakeless: true });
  assert.deepEqual([said, ran], ["0", true]);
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

test("AC-1492-1: WHEN a .git is made above the fake after fakeGh returns THEN the spawn throws, naming it, and the sentinel never runs", unixOnly, () => {
  const outer = tmp();
  const real = sentinel();
  const { env } = fakeGh(folder(outer, "fake"), API);
  folder(outer, ".git");
  const named = (error) => error.message.includes(join(outer, ".git")) && /fake gh would be skipped/.test(error.message);
  assert.throws(() => callGh(env, real, folder(outer, "work")), named);
  assert.equal(real.ran(), false);
});

test("AC-1492-2: WHEN PATH names the fake through a link inside the child's checkout THEN the spawn throws and the sentinel never runs", unixOnly, () => {
  const checkout = tmp();
  folder(checkout, ".git");
  const real = sentinel();
  const { env } = fakeGh(tmp(), API);
  const [bin, ...rest] = env.PATH.split(delimiter);
  symlinkSync(bin, join(checkout, "tools"));
  const PATH = [join(checkout, "tools"), ...rest].join(delimiter);
  assert.throws(() => callGh({ ...env, PATH }, real, folder(checkout, "work")), /names the fake gh by another path/);
  assert.equal(real.ran(), false);
});

test("AC-1492-3: WHEN bin/gh is already a link into a checkout THEN fakeGh replaces it, the fake answers and the sentinel never runs", unixOnly, () => {
  const checkout = tmp();
  folder(checkout, ".git");
  put(checkout, "gh", "#!/bin/sh\nexit 9\n");
  const dir = tmp();
  symlinkSync(join(checkout, "gh"), join(folder(dir, "bin"), "gh"));
  const real = sentinel();
  const { env } = fakeGh(dir, API);
  assert.equal(lstatSync(join(dir, "bin", "gh")).isSymbolicLink(), false);
  assert.equal(readFileSync(join(checkout, "gh"), "utf8"), "#!/bin/sh\nexit 9\n", "nothing is written through the link");
  assertAnswered(callGh(env, real, folder(checkout, "work")), real);
});
