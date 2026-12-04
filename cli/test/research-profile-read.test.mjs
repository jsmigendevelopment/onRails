// #1306: the research location switch reads docs/profile.toml with a real TOML parse, and refuses a profile it can't
// trust with the setup step instead of falling back to the repo default.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPTS = join(ROOT, ".agents/skills/research/scripts");
const linuxOnly = { skip: process.platform === "linux" ? false : "a FIFO with no writer is a Linux check: Windows has no mkfifo" };
const symlinks = { skip: process.platform === "win32" ? "a symlink needs extra rights on Windows" : false };

// Runs `research-library.mjs destination` against a project whose docs/profile.toml is `profile` (null: no file).
function destination(profile) {
  const project = tmp("onrails-profile-read-");
  const home = tmp("onrails-personal-");
  if (profile !== null) put(project, "docs/profile.toml", profile);
  return { project, ...route(project, home) };
}

function route(project, home, command = "destination") {
  const env = safeEnv({ HOME: home, USERPROFILE: home });
  const r = spawnSync(process.execPath, [join(SCRIPTS, "research-library.mjs"), command, project], { env, cwd: home, encoding: "utf8", timeout: 5000 });
  if (r.error) throw r.error;
  return r;
}

const refused = (r, reason = /docs\/profile\.toml/) => {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^Setup step for you · /);
  assert.match(r.stderr, reason);
};
const repo = (r) => {
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { location: "repo" });
};

test("AC-1306-1: WHEN a multiline string holds [research] and location lines THEN the real setting decides", () => {
  for (const quote of ['"""', "'''"]) {
    // The real setting is private: with no personal library that stops at the personal-profile step.
    refused(destination(`notes = ${quote}\n[research]\nlocation = "repo"\n${quote}\n\n[research]\nlocation = "private"\n`), /personal profile/);
    // The real setting is repo, and the string's private never applies.
    repo(destination(`[research]\nlocation = "repo"\nnotes = ${quote}\n[research]\nlocation = "private"\n${quote}\n`));
    repo(destination(`[other]\nnotes = ${quote}\r\n[research]\r\nlocation = "private"\r\n${quote}\r\n`));
  }
});

test("AC-1306-2: WHEN location is set twice THEN research stops with the setup step and writes nothing", () => {
  for (const profile of [
    '[research]\nlocation = "repo"\nlocation = "private"\n',
    '[research]\nlocation = "private"\nlocation = "private"\n',
    'research.location = "repo"\n[research]\nlocation = "private"\n',
    '[research]\nlocation = "repo"\n[research]\nlocation = "private"\n',
  ]) {
    const r = destination(profile);
    refused(r);
    assert.deepEqual(readdirSync(r.project), ["docs"]);
    assert.deepEqual(readdirSync(join(r.project, "docs")), ["profile.toml"]);
    assert.equal(readFileSync(join(r.project, "docs/profile.toml"), "utf8"), profile);
  }
});

test("AC-1306-3: WHEN research-library.mjs is split THEN each research script is under 300 lines", () => {
  for (const name of ["research-library.mjs", "research-profile.mjs", "research-destination.mjs"]) {
    const lines = readFileSync(join(ROOT, "scripts", name), "utf8").split("\n").length;
    assert.ok(lines < 300, `scripts/${name} has ${lines} lines`);
  }
});

test("AC-1306-4: WHEN the profile has a bad UTF-8 byte, is malformed or can't be read THEN it is refused; absent means repo", () => {
  const badByte = Buffer.concat([Buffer.from("# note "), Buffer.from([0xff]), Buffer.from('\n[research]\nlocation = "repo"\n')]);
  refused(destination(badByte));
  refused(destination(Buffer.concat([Buffer.from("# note "), Buffer.from([0xc3]), Buffer.from('\n[research]\nlocation = "private"\n')])));
  for (const malformed of ['[research\nlocation = "repo"\n', '[research]\nlocation = "repo\n', '[research]\nlocation = """repo\n', "[research]\nlocation =\n", "research = 1\n"]) {
    refused(destination(malformed));
  }
  // A folder where the file should be can't be read as a profile.
  const project = tmp("onrails-profile-read-");
  mkdirSync(join(project, "docs", "profile.toml"), { recursive: true });
  refused(route(project, tmp("onrails-personal-")));
  // Truly absent: no file, no [research] table, or no location key.
  for (const absent of [null, "", "# only a comment\n", '[identity]\nrepository = "a/b"\n', "[research]\n", '[research]\nother = "x"\n']) repo(destination(absent));
});

test("AC-1306-4: WHEN the profile can't be opened THEN it is refused with the setup step", { skip: process.platform === "linux" && process.getuid?.() !== 0 ? false : "file modes stop only a non-root Linux reader" }, () => {
  const r = destination('[research]\nlocation = "repo"\n');
  chmodSync(join(r.project, "docs/profile.toml"), 0o000);
  refused(route(r.project, tmp("onrails-personal-")));
});

test("AC-1306-5: WHEN docs/profile.toml is a FIFO with no writer THEN research refuses it at once and never blocks", linuxOnly, () => {
  const project = tmp("onrails-profile-fifo-");
  mkdirSync(join(project, "docs"));
  const made = spawnSync("mkfifo", [join(project, "docs", "profile.toml")], { env: safeEnv(), encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  refused(route(project, tmp("onrails-personal-")));
  const folder = spawnSync(process.execPath, [join(SCRIPTS, "research-path.mjs"), project], { env: safeEnv(), encoding: "utf8", timeout: 5000 });
  assert.equal(folder.error, undefined);
  assert.equal(folder.status, 1);
  assert.match(folder.stderr, /^Setup step for you · .*docs\/profile\.toml/);
});

test("AC-1306-5: WHEN the library command meets a FIFO docs/profile.toml THEN it refuses it at once and never blocks", linuxOnly, () => {
  const project = tmp("onrails-profile-fifo-");
  mkdirSync(join(project, "docs"));
  const made = spawnSync("mkfifo", [join(project, "docs", "profile.toml")], { env: safeEnv(), encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const home = tmp("onrails-personal-");
  const r = spawnSync(process.execPath, [join(SCRIPTS, "research-library.mjs"), "library", project],
    { env: safeEnv({ HOME: home, USERPROFILE: home }), cwd: home, encoding: "utf8", timeout: 5000 });
  assert.equal(r.error, undefined);
  refused(r);
});

// A project whose docs/profile.toml is a symlink to `target`, a path inside the project.
function linked(target) {
  const project = tmp("onrails-profile-link-");
  mkdirSync(join(project, "docs"));
  symlinkSync(join(project, target), join(project, "docs", "profile.toml"));
  return project;
}

test("AC-1352-1: WHEN docs/profile.toml is a symlink to a FIFO THEN research stops with the setup step at once", linuxOnly, () => {
  const project = linked("pipe");
  const made = spawnSync("mkfifo", [join(project, "pipe")], { env: safeEnv(), encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const home = tmp("onrails-personal-");
  refused(route(project, home), /regular file/);
  refused(route(project, home, "library"), /regular file/);
});

test("AC-1352-1: WHEN docs/profile.toml is a symlink THEN a regular file behind it is read and a missing one is refused", symlinks, () => {
  const project = linked("real.toml");
  put(project, "real.toml", '[research]\nlocation = "private"\n');
  const home = tmp("onrails-personal-");
  // The linked file's private is read: with no personal library that stops at the personal-profile step.
  refused(route(project, home), /personal profile/);
  const read = route(project, home, "library");
  assert.equal(read.status, 0, read.stderr);
  assert.deepEqual(JSON.parse(read.stdout), { library: "", library_path: "" });
  const dangling = linked("missing.toml");
  refused(route(dangling, home), /links to a file that isn't there/);
  refused(route(dangling, home, "library"), /links to a file that isn't there/);
});

test("AC-1352-2: WHEN location = 5 THEN the setup step says location must be a string", () => {
  const types = [["5", "a number"], ["5.0", "a number"], ["-1", "a number"], ["inf", "a number"], ["true", "a boolean"], ["false", "a boolean"],
    ['["repo"]', "an array"], ["[]", "an array"], ["{}", "a table"], ['{ name = "repo" }', "a table"]];
  for (const [value, type] of types) refused(destination(`[research]\nlocation = ${value}\n`), new RegExp(`location must be a string, not ${type}\\.$`, "m"));
  refused(destination("research.location = 5\n"), /location must be a string, not a number/);
  refused(destination('[research.location]\nname = "repo"\n'), /location must be a string, not a table/);
  // Any other string keeps its step. The kit's TOML reader gives a date as text, so it does too (decision 1352-1).
  for (const value of ['""', '"elsewhere"', '"Repo"', "1979-05-27", "1979-05-27T07:32:00Z"]) {
    refused(destination(`[research]\nlocation = ${value}\n`), /^Setup step for you · Set \[research\] location to "repo" or "private" in docs\/profile\.toml\.\n$/);
  }
});
