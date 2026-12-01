// #1111: writing-for-people's resolve-voice.mjs picks the voice from [writing] default_voice. A project that sets
// nothing writes in the neutral voice, so the owner's home voice never reaches a client project. Every home here is a
// temp folder: in-process calls pass it, children get it as HOME and USERPROFILE (AC-1111-11).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findProject, NEUTRAL, readVoiceSetting, resolveVoice } from "../../.agents/skills/writing-for-people/scripts/resolve-voice.mjs";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/writing-for-people/scripts/resolve-voice.mjs");
const SECRET = "SECRET-VOICE-LINE do not print";

/** A temp home whose ~/.onrails/profile.toml holds `home` (none when null), with a voice file per name in `voices`. */
function makeHome(homeToml, voices = []) {
  const home = tmp("onrails-home-");
  if (homeToml !== null) put(home, ".onrails/profile.toml", homeToml);
  for (const name of voices) put(home, `.onrails/voices/${name}.toml`, `[voice]\nid = "${name}"\nrules = ["${SECRET}"]\n`);
  return home;
}

/** A temp project with docs/, and docs/profile.toml holding `toml` unless it is null. */
function makeProject(toml) {
  const dir = tmp("onrails-proj-");
  mkdirSync(join(dir, "docs"));
  if (toml !== null) put(dir, "docs/profile.toml", toml);
  return dir;
}

/** A temp folder outside any project: a git top level with no docs/, so the walk up stops there and never reaches a
 * docs/ folder higher up on the machine running the tests. */
function outsideProject() {
  const dir = tmp("onrails-cwd-");
  mkdirSync(join(dir, ".git"));
  return dir;
}

const voiceToml = (value) => `[writing]\ndefault_voice = ${value}\nlanguage = "en"\n`;
const voicePath = (home, name) => join(home, ".onrails", "voices", `${name}.toml`);

/** Runs the script as a child in cwd with home as HOME and USERPROFILE. */
function run(cwd, home, args = []) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home }) });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** resolveVoice with a recorder: every profile it opens is listed in `opened`. */
function resolveRecorded(projectDir, home) {
  const opened = [];
  const io = { read: (p) => (opened.push(resolve(p)), readFileSync(p, "utf8")) };
  return { ...resolveVoice({ projectDir, home, io }), opened };
}

test("AC-1111-1: WHEN the project has no [writing] table and home sets a voice THEN the voice is neutral", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  for (const project of [makeProject('[me]\nname = "x"\n'), makeProject(null)]) {
    const r = run(project, home);
    assert.equal(r.code, 0);
    assert.equal(r.out, `voice: neutral (no voice set for this project)\n${NEUTRAL}\n`);
    assert.equal(r.err, "");
  }
});

test("AC-1111-2: WHEN the project sets \"home\" and home sets voice a THEN it prints voice a via docs/profile.toml", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  const r = run(makeProject(voiceToml('"home"')), home);
  assert.equal(r.out, `voice: a (home, via docs/profile.toml)\n${voicePath(home, "a")}\n`);
});

test("AC-1111-3: WHEN the project sets voice b and its file exists THEN it prints voice b, whatever home sets", () => {
  for (const homeToml of [voiceToml('"a"'), voiceToml('"neutral"'), null]) {
    const home = makeHome(homeToml, ["a", "b"]);
    const r = run(makeProject(voiceToml('"b"')), home);
    assert.equal(r.out, `voice: b (docs/profile.toml)\n${voicePath(home, "b")}\n`);
  }
});

test("AC-1111-4: WHEN the project sets \"home\" and home sets nothing THEN the voice is neutral", () => {
  for (const homeToml of [null, '[me]\nname = "x"\n', '[writing]\nlanguage = "en"\n']) {
    const r = resolveVoice({ projectDir: makeProject(voiceToml('"home"')), home: makeHome(homeToml, ["a"]) });
    assert.equal(r.voice, "neutral");
    assert.equal(r.path, NEUTRAL);
    assert.deepEqual(r.warnings, []);
  }
});

test("AC-1111-5: WHEN the named voice file is missing THEN the voice is neutral with one warning naming it, exit 0", () => {
  const home = makeHome(voiceToml('"a"'));
  const project = makeProject(voiceToml('"b"'));
  const r = run(project, home);
  assert.equal(r.code, 0);
  assert.equal(r.out, `voice: neutral (fallback)\n${NEUTRAL}\n`);
  const lines = r.err.trim().split("\n");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /voice "b" set by default_voice in docs\/profile\.toml has no readable/);
  const viaHome = run(makeProject(voiceToml('"home"')), home);
  assert.equal(viaHome.code, 0);
  assert.match(viaHome.out, /^voice: neutral \(fallback\)\n/);
  assert.match(viaHome.err, /voice "a" set by default_voice in ~\/\.onrails\/profile\.toml, via docs\/profile\.toml/);
});

const BAD = ['"../x"', '"/etc/x"', '"a/b"', '"A"', '""', "1", "true", '["a"]', '{ x = "a" }', '"..\\\\x"', '"C:\\\\x"', '"a\\\\b"'];

test("AC-1111-6: WHEN a project or home value is a path, upper case, empty or not a string THEN it is refused and nothing outside the voices folder is opened", () => {
  for (const bad of BAD) {
    const home = makeHome(voiceToml(bad), ["a"]);
    // Every path-like target exists, so only the refusal keeps it out.
    put(home, ".onrails/x.toml", SECRET);
    put(home, ".onrails/voices/a/b.toml", SECRET);
    const project = makeProject(voiceToml(bad));
    const fromProject = resolveRecorded(project, home);
    assert.equal(fromProject.voice, "neutral", `project ${bad}`);
    assert.equal(fromProject.path, NEUTRAL);
    assert.equal(fromProject.warnings.length, 1);
    assert.deepEqual(fromProject.opened, [resolve(project, "docs", "profile.toml")]);
    const outside = outsideProject();
    const fromHome = resolveRecorded(outside, home);
    assert.equal(fromHome.voice, "neutral", `home ${bad}`);
    assert.equal(fromHome.warnings.length, 1);
    assert.deepEqual(fromHome.opened, [resolve(home, ".onrails", "profile.toml")]);
    const viaHome = resolveRecorded(makeProject(voiceToml('"home"')), home);
    assert.equal(viaHome.voice, "neutral", `home ${bad} via "home"`);
    for (const r of [fromProject, fromHome, viaHome]) assert.doesNotMatch(JSON.stringify(r), /SECRET/);
  }
});

test("AC-1111-7: WHEN the value is not a valid slug, \"neutral\" or \"home\" THEN it is refused, fail-closed to neutral", () => {
  const long = "a".repeat(41);
  const values = ['"a_b"', '"-a"', `"${long}"`, '"h\u00e9llo"', '"\u0430"', '"a.toml"', '".."', '"neutral "', '"HOME"', '"a\\u002fb"',
    '"""a"""', "'''a'''", '"a" "b"', '"a\\nb"', '"a\\u0000"'];
  const home = makeHome(voiceToml('"a"'), ["a", "a-b", "hello", "home", long.slice(0, 40)]);
  for (const value of values) {
    const r = resolveVoice({ projectDir: makeProject(voiceToml(value)), home });
    assert.equal(r.voice, "neutral", value);
    assert.equal(r.warnings.length, 1, value);
    assert.match(r.warnings[0], /default_voice in docs\/profile\.toml/);
  }
  // At home, "home" is not a value either, and the forty-character limit holds.
  assert.equal(resolveVoice({ projectDir: outsideProject(), home: makeHome(voiceToml('"home"'), ["home"]) }).voice, "neutral");
  assert.equal(resolveVoice({ projectDir: makeProject(voiceToml(`"${long.slice(0, 40)}"`)), home }).voice, long.slice(0, 40));
});

test("AC-1111-7: WHEN [writing] default_voice is set twice, in [[writing]], [writing.x], a dotted key or an inline table THEN it is refused", () => {
  const home = makeHome(voiceToml('"a"'), ["a", "b"]);
  const tomls = [
    '[writing]\ndefault_voice = "b"\ndefault_voice = "b"\n',
    '[writing]\ndefault_voice = "b"\n[other]\n[writing]\ndefault_voice = "b"\n',
    '[[writing]]\ndefault_voice = "b"\n',
    '[writing.x]\ndefault_voice = "b"\n',
    'writing.default_voice = "b"\n',
    'writing = { default_voice = "b" }\n',
    '"writing" = { default_voice = "b" }\n',
  ];
  for (const toml of tomls) {
    assert.equal(readVoiceSetting(toml).state, "bad", toml);
    assert.equal(resolveVoice({ projectDir: makeProject(toml), home }).voice, "neutral", toml);
  }
  // The quoted spellings of the table and the key are the same setting.
  for (const toml of ['["writing"]\n"default_voice" = "b"\n', "[ 'writing' ]\r\n'default_voice' = 'b' # c\r\n"]) {
    assert.deepEqual(readVoiceSetting(toml), { state: "set", value: "b" });
  }
});

test("AC-1111-9: WHEN there is no docs/ folder and home sets voice a THEN the voice is a", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  const r = run(outsideProject(), home);
  assert.equal(r.out, `voice: a (home, ~/.onrails/profile.toml)\n${voicePath(home, "a")}\n`);
  // The home folder from before the rename to onRails works while it is the only one.
  const legacy = tmp("onrails-home-");
  put(legacy, ".ai-dev-workflow/profile.toml", voiceToml('"a"'));
  put(legacy, ".ai-dev-workflow/voices/a.toml", "[voice]\n");
  const old = resolveVoice({ projectDir: outsideProject(), home: legacy });
  assert.equal(old.path, join(legacy, ".ai-dev-workflow", "voices", "a.toml"));
  assert.equal(old.source, "home, ~/.ai-dev-workflow/profile.toml");
});

test("AC-1111-10: WHEN --json is passed THEN stdout is one JSON object with voice, path, source and warnings, and no voice line", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  for (const [project, voice] of [[makeProject(voiceToml('"home"')), "a"], [makeProject(voiceToml('"zz"')), "neutral"], [outsideProject(), "a"]]) {
    const r = run(project, home, ["--json"]);
    assert.equal(r.code, 0);
    const parsed = JSON.parse(r.out);
    assert.deepEqual(Object.keys(parsed), ["voice", "path", "source", "warnings"]);
    assert.equal(parsed.voice, voice);
    assert.equal(r.out.trim().split("\n").length, 1);
    assert.doesNotMatch(r.out + r.err, /SECRET/);
  }
  assert.doesNotMatch(run(makeProject(voiceToml('"home"')), home).out, /SECRET/);
});

test("AC-1111-11: WHEN HOME and USERPROFILE point to a temp folder THEN the script reads that home and no other", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  const r = run(outsideProject(), home, ["--json"]);
  assert.equal(JSON.parse(r.out).path, voicePath(home, "a"));
  const empty = tmp("onrails-home-");
  assert.equal(JSON.parse(run(outsideProject(), empty, ["--json"]).out).source, "no voice set");
});

test("AC-1111-threat: WHEN a cloned repo's docs/ or docs/profile.toml is a link to the reader's home profile THEN the voice is neutral", (t) => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  const linkedDocs = tmp("onrails-proj-");
  symlinkSync(join(home, ".onrails"), join(linkedDocs, "docs"), "junction");
  assert.equal(resolveVoice({ projectDir: linkedDocs, home }).voice, "neutral");
  const linkedFile = makeProject(null);
  try {
    symlinkSync(join(home, ".onrails", "profile.toml"), join(linkedFile, "docs", "profile.toml"), "file");
  } catch (error) {
    if (error.code !== "EPERM") throw error;
    return t.skip("file symlinks need extra rights on this Windows account; the junction case above still ran");
  }
  const r = resolveVoice({ projectDir: linkedFile, home });
  assert.equal(r.voice, "neutral");
  assert.equal(r.warnings.length, 1);
});

test("AC-1111-threat: WHEN a project sets \"neutral\" or the usage is wrong THEN nothing of home is used", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  assert.deepEqual(resolveVoice({ projectDir: makeProject(voiceToml('"neutral"')), home }), { voice: "neutral", path: NEUTRAL, source: "docs/profile.toml", warnings: [] });
  const r = run(tmp(), home, ["--bogus"]);
  assert.equal(r.code, 2);
  assert.equal(r.out, "");
});

test("AC-1111-12: WHEN step 2 of writing-for-people is read THEN it runs the script first, loads only the printed file, and never sends a client to \"home\"", () => {
  const skill = readFileSync(join(REPO, ".agents/skills/writing-for-people/SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const step = skill.split(/^2\. /m)[1].split(/^3\. /m)[0];
  assert.match(step, /^\*\*Load the voice\.\*\* First run `node \.agents\/skills\/writing-for-people\/scripts\/resolve-voice\.mjs`/);
  assert.match(step, /Open only that file/);
  assert.match(step, /client[^\n]*default_voice[^\n]*Never `"home"`/);
});

test("AC-1111-9: WHEN the script runs from <project>/src/deep in a client project with no [writing] THEN the voice is neutral", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  const project = makeProject('[me]\nname = "client"\n');
  mkdirSync(join(project, "src", "deep"), { recursive: true });
  const r = run(join(project, "src", "deep"), home);
  assert.equal(r.out, `voice: neutral (no voice set for this project)\n${NEUTRAL}\n`);
  assert.equal(resolveVoice({ projectDir: join(project, "src"), home }).voice, "neutral");
  // The project's own setting is found from below too.
  put(project, "docs/profile.toml", voiceToml('"home"'));
  assert.equal(resolveVoice({ projectDir: join(project, "src", "deep"), home }).voice, "a");
});

test("AC-1111-9: WHEN the walk up meets the git top level before any docs/ THEN it stops there and the home default applies", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  const outer = makeProject(null);
  const repo = join(outer, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(join(repo, "src"));
  assert.equal(findProject(join(repo, "src")), null);
  assert.equal(resolveVoice({ projectDir: join(repo, "src"), home }).voice, "a");
  assert.equal(findProject(join(outer, "x", "y")), outer);
});

test("AC-1111-threat: WHEN --project or the working folder is <owner>/lnk/b and lnk links into a client repo with no [writing] THEN the voice is neutral", () => {
  const home = makeHome(voiceToml('"a"'), ["a"]);
  const owner = makeProject(voiceToml('"home"'));
  const client = makeProject('[me]\nname = "client"\n');
  mkdirSync(join(client, ".git"));
  mkdirSync(join(client, "sub", "b"), { recursive: true });
  // A junction needs no extra rights on Windows; elsewhere the type is ignored and it is a folder symlink.
  symlinkSync(join(client, "sub"), join(owner, "lnk"), "junction");
  const start = join(owner, "lnk", "b");
  const expected = `voice: neutral (no voice set for this project)\n${NEUTRAL}\n`;
  assert.equal(run(outsideProject(), home, ["--project", start]).out, expected);
  assert.equal(run(start, home).out, expected);
  // The owner's own folder still gets the owner's voice.
  assert.match(run(owner, home).out, /^voice: a \(home, via docs\/profile\.toml\)/);
  // A start folder that can't be resolved gives neutral with one warning.
  const gone = resolveVoice({ projectDir: join(owner, "missing"), home });
  assert.equal(gone.voice, "neutral");
  assert.equal(gone.warnings.length, 1);
});
