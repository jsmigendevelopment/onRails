import assert from "node:assert/strict";
import { win32 } from "node:path";
import { test } from "node:test";
import { main as identityMain } from "../src/preflight-identity.mjs";
import { runIdentityProbe } from "../src/preflight-sys.mjs";
import { logger, put, safeEnv, tmp } from "./helpers.mjs";

const PROGRAM_FILES = "C:\\Program Files";
const INSTALLED = `${PROGRAM_FILES}\\GitHub CLI`;
const GH = `${INSTALLED}\\gh.exe`;
const CWD = "C:\\Checkout";
const USERS_HOME = "C:\\Users\\Agent";
const USER_BIN = `${USERS_HOME}\\bin`;
const OTHER_GH = `${USER_BIN}\\gh.exe`;
const FAKE_INSTALL = `${USERS_HOME}\\GitHub CLI`;
const RESPONSE = Buffer.from('HTTP/2.0 200 OK\r\n\r\n{"login":"agent"}');

function windows(path, { files = [], dirs = [], caseSensitive = [], env = {}, installed = GH } = {}) {
  const entries = new Map();
  const key = (name) => {
    const file = win32.normalize(name).replace(/\\$/, "");
    const inSensitiveDir = caseSensitive.some((dir) => win32.dirname(file).toLowerCase() === dir.toLowerCase());
    return inSensitiveDir ? file : file.toLowerCase();
  };
  const add = (entry, directory) => {
    const [name, target, error] = typeof entry === "string" ? [entry] : entry;
    for (let parent = win32.dirname(name); !entries.has(key(parent)); parent = win32.dirname(parent)) {
      entries.set(key(parent), { name: parent, directory: true });
    }
    entries.set(key(name), { name, target, error, directory });
  };
  for (const file of [installed, ...files].filter(Boolean)) add(file, false);
  for (const dir of [CWD, ...dirs]) add(dir, true);
  const lookup = (file) => {
    const entry = entries.get(key(file));
    if (!entry) throw Object.assign(new Error("Missing Windows fixture path"), { code: "ENOENT" });
    return entry;
  };
  const fs = {
    lstat: (file) => {
      const entry = lookup(file);
      return { isFile: () => !entry.directory && !entry.target,
        isDirectory: () => entry.directory && !entry.target, isSymbolicLink: () => Boolean(entry.target) };
    },
    realpath: (file) => {
      const entry = lookup(file);
      if (entry.error) throw Object.assign(new Error("Unreadable Windows fixture path"), { code: entry.error });
      return entry.target ? lookup(entry.target).name : entry.name;
    },
  };
  const calls = [];
  const overrides = { PATH: path, ...env };
  const checkedEnv = safeEnv(overrides, { cwd: project });
  // Keep host Windows variables out of the simulated probe.
  const probeEnv = Object.fromEntries(Object.keys(overrides).map((name) => [name, checkedEnv[name]]));
  return {
    calls,
    identity: (cmd, args) => cmd === "gh" ? runIdentityProbe(cmd, args, CWD, {
      platform: "win32",
      env: probeEnv,
      fs,
      run: (file, argv) => {
        calls.push([file, ...argv]);
        return { status: 0, stdout: RESPONSE };
      },
    }) : null,
  };
}

const project = tmp("onrails-identity-windows-");
put(project, "docs/stack.md", "- **Level:** full\n");
put(project, "docs/profile.toml", "[identity]\nallow_personal_login = true\n");

function unattended(sys) {
  const log = logger();
  const status = identityMain(["--unattended"], { dir: project, sys, write: log });
  return { status, out: log.text(), calls: sys.calls };
}

for (const path of [INSTALLED, "/c/Program Files/GitHub CLI", "C:\\PROGRAM FILES\\GitHub CLI", "c:/program files/github cli"]) {
  test(`AC-1102-1 (AC-N-1): reads the installed gh via ${path} with an implied .exe`, () => {
    const sys = windows(path);
    assert.deepEqual(unattended(sys), { status: 0, out: "GitHub agent identity · narrow\n",
      calls: [[GH, "api", "--include", "user"]] });
  });
}

test("AC-1102-1: a genuine DOS short directory name resolves to the installed gh", () => {
  const short = "C:\\PROGRA~1\\GITHUB~1";
  const result = unattended(windows(short, { dirs: [[short, INSTALLED]] }));
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls, [[GH, "api", "--include", "user"]]);
});

test("AC-1102-1: an extensionless alias resolves to the same installed gh", () => {
  const result = unattended(windows("/c/Links", { files: [["C:\\Links\\gh", GH]] }));
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls, [[GH, "api", "--include", "user"]]);
});

test("AC-1102-1: an explicit non-default Windows system drive can hold the installation", () => {
  const installed = "D" + GH.slice(1);
  const result = unattended(windows(win32.dirname(installed), { installed, env: { systemdrive: "d:" } }));
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls, [[installed, "api", "--include", "user"]]);
});

test("AC-1102-1: PATHEXT ending in .CMD still selects the installed .EXE first", () => {
  const result = unattended(windows(INSTALLED, { files: [`${INSTALLED}\\gh.cmd`], env: { PATHEXT: ".EXE;.CMD" } }));
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls, [[GH, "api", "--include", "user"]]);
});

test("AC-1102-1: a trailing PATH separator is allowed after the installed gh", () => {
  const result = unattended(windows(`${INSTALLED};`));
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls, [[GH, "api", "--include", "user"]]);
});

test("AC-1102-1: a relative PATH entry is allowed after the installed gh", () => {
  const result = unattended(windows(`${INSTALLED};bin`, { files: [`${CWD}\\bin\\gh.exe`] }));
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls, [[GH, "api", "--include", "user"]]);
});

test("AC-1102-2: Full refuses an empty PATH entry before the installed gh even when the current folder has no gh", () => {
  const result = unattended(windows(`;${INSTALLED}`, { env: { NoDefaultCurrentDirectoryInExePath: "1" } }));
  assert.equal(result.status, 1);
  assert.match(result.out, /unknown.*refused on Full.*first gh on PATH differs from the trusted gh/i);
  assert.deepEqual(result.calls, []);
});

const ahead = (first) => `${first};${INSTALLED}`;
const refused = [
  ["the current folder before PATH", INSTALLED, { files: [`${CWD}\\gh.exe`] }],
  ["an earlier user-writable directory", ahead(USER_BIN), { files: [OTHER_GH] }],
  ...["cmd", "bat", "ps1"].map((ext) => [`a .${ext} chosen before .exe by PATHEXT`, INSTALLED,
    { files: [`${INSTALLED}\\gh.${ext}`], env: { PATHEXT: `.${ext.toUpperCase()};.EXE` } }]),
  ["a gh symlink with a different target", ahead("C:\\Links"),
    { files: [["C:\\Links\\gh.exe", OTHER_GH], OTHER_GH] }],
  ["a junction to a directory with a different gh", ahead("C:\\Links"),
    { dirs: [["C:\\Links", USER_BIN]], files: [OTHER_GH] }],
  ["a relative PATH entry", ahead("bin"), { files: [`${CWD}\\bin\\gh.exe`] }],
  ["an empty PATH entry even with implicit current-directory search disabled", ahead(""),
    { files: [`${CWD}\\gh.exe`], env: { NoDefaultCurrentDirectoryInExePath: "1" } }],
  ["a mixed-case Git Bash path to a different gh", ahead("/c/uSeRs/aGeNt/BIN"), { files: [OTHER_GH] }],
  ["a different gh on another drive with the same directory spelling", ahead("D" + INSTALLED.slice(1)),
    { files: ["D" + GH.slice(1)] }],
  ["a drive-relative PATH entry", ahead("C:bin"), {}],
  ["a current-drive-rooted PATH entry", ahead("\\Users\\Agent\\bin"), { files: [OTHER_GH] }],
  ["a device namespace path", ahead(`\\\\?\\${USER_BIN}`), { files: [OTHER_GH] }],
  ["a quoted user-writable directory", ahead(`"${USER_BIN}"`), { files: [OTHER_GH] }],
  ["a junction followed by a parent directory component", ahead("C:\\Links\\.."),
    { dirs: [["C:\\Links", USER_BIN]], files: ["C:\\Users\\Agent\\gh.exe"] }],
  ["a DOS short name resolving to a different folder", ahead("C:\\PROGRA~2\\GITHUB~1"),
    { dirs: [["C:\\PROGRA~2\\GITHUB~1", USER_BIN]], files: [OTHER_GH] }],
  ["a broken gh link with a trusted installation later on PATH", ahead("C:\\Links"),
    { files: [["C:\\Links\\gh.exe", OTHER_GH]] }],
  ["an unreadable gh before the installation", ahead(USER_BIN), { files: [[OTHER_GH, null, "EACCES"]] }],
  ["a redirected installed gh", INSTALLED, { files: [[GH, OTHER_GH], OTHER_GH] }],
  ["a junction replacing the GitHub CLI installation directory", INSTALLED,
    { dirs: [[INSTALLED, USER_BIN]], files: [OTHER_GH] }],
  ["a redirected ProgramFiles environment variable", FAKE_INSTALL,
    { installed: null, files: [`${FAKE_INSTALL}\\gh.exe`], env: { ProgramFiles: USERS_HOME } }],
  ["ambiguous casing of the PATH variable", ahead(USER_BIN), { files: [OTHER_GH], env: { ["Path"]: INSTALLED } }],
  ["a separate .EXE in a case-sensitive folder", INSTALLED, { files: [`${INSTALLED}\\gh.EXE`], caseSensitive: [INSTALLED] }],
  ["an extensionless Git Bash command", ahead("/c/Users/Agent/bin"), { files: [`${USER_BIN}\\gh`] }],
  ["a .COM chosen before .exe", INSTALLED, { files: [`${INSTALLED}\\gh.com`] }],
  ["a .cmd link to the installed .exe chosen before .exe", INSTALLED,
    { files: [[`${INSTALLED}\\gh.cmd`, GH]], env: { PATHEXT: ".CMD;.EXE" } }],
];

for (const [name, path, options] of refused) {
  test(`AC-1102-2 (AC-N-2): Full refuses ${name}`, () => {
    const result = unattended(windows(path, options));
    assert.equal(result.status, 1);
    assert.match(result.out, /unknown.*refused on Full.*first gh on PATH differs from the trusted gh/i);
    assert.deepEqual(result.calls, []);
  });
}
