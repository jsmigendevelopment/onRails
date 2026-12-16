// #1352: #1306 moved nine names out of research-library.mjs into research-profile.mjs and research-destination.mjs, and
// re-exported them. Each one, from its new file and through the re-export, answers a fixed set of inputs as the module
// before the split did. The expected values were recorded once by running that module; this file reads no git history.
// Intended changes in #1306 are left out here and pinned by research-profile-read.test.mjs instead: a profile that isn't
// a regular file (AC-1306-4, AC-1306-5), a key set twice (AC-1306-2), a byte that isn't UTF-8 or malformed TOML
// (AC-1306-4) and a multiline string (AC-1306-1). A location that isn't a string is #1352's own change (AC-1352-2).
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import * as destination from "../../scripts/research-destination.mjs";
import * as library from "../../scripts/research-library.mjs";
import * as profile from "../../scripts/research-profile.mjs";
import { put, tmp } from "./helpers.mjs";

const MOVED = new Map([
  ...["PERSONAL_KEYS", "PERSONAL_NOTE", "VOICE_NOTE", "personalValues", "stripPersonal", "personalProfilePath", "readLibrarySetting"]
    .map((name) => [name, profile]),
  ...["checkPrivate", "researchDestination"].map((name) => [name, destination]),
]);

const TEXTS = [
  '[research]\nlibrary = "owner/repo"\nlibrary_path = "~/lib"\nlocation = "private"\n',
  "[research]\r\nlibrary = 'owner/repo'\r\n[me]\r\ninput = \"voice\"\r\n",
  '[writing]\ndefault_voice = "mine"\n[other]\nlibrary = "owner/repo"\n',
  'writing.default_voice = "mine"\ndefault_voice = "mine"\n["research"]\n"library" = "owner/repo" # a note\nlibrary_path = ""\n',
  '[research.sub]\nlibrary = "owner/repo"\n[research]\n"lib\\u0072ary" = "owner/repo"\n',
  'writing = { default_voice = "mine" }\n[[research]]\nlibrary = "owner/repo"\n',
  "",
];
const PROFILES = [null, '[research]\nlocation = "repo"\n', 'research.location = "repo"\n', '[research]\nlocation = "repo" # a note\n',
  '[research]\nother = "x"\n', '[other]\nlocation = "private"\n', 'location = "private"\n[research]\n', '[research]\nlocation = "elsewhere"\n',
  '[research]\nlocation = ""\n', '[research]\nlocation = "private"\n', "[research]\nlocation = 'private'\n"];

// The temp folders in an answer as <name>, and "/" for the separator, so the recorded values hold on any machine.
const scrub = (value, dirs) => JSON.parse(Object.entries(dirs)
  .reduce((text, [name, dir]) => text.split(JSON.stringify(dir).slice(1, -1)).join(`<${name}>`), JSON.stringify(value))
  .replaceAll("\\\\", "/"));

// researchDestination reads the personal profile from the home folder: HOME, or USERPROFILE on Windows.
function withHome(home, fn) {
  const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(was)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

const CASES = {
  PERSONAL_KEYS: (m) => m.PERSONAL_KEYS,
  PERSONAL_NOTE: (m) => m.PERSONAL_NOTE,
  VOICE_NOTE: (m) => m.VOICE_NOTE,
  personalValues: (m) => TEXTS.map((t) => m.personalValues(t)),
  stripPersonal: (m) => TEXTS.map((t) => m.stripPersonal(t)),
  personalProfilePath: (m) => [[], [".ai-dev-workflow"], [".onrails", ".ai-dev-workflow"]].map((folders) => {
    const home = tmp("onrails-moved-");
    for (const folder of folders) mkdirSync(join(home, folder));
    return relative(home, m.personalProfilePath(home)).replaceAll("\\", "/");
  }),
  readLibrarySetting: (m) => {
    const [home, old, project, bare, quiet] = [1, 2, 3, 4, 5].map(() => tmp("onrails-moved-"));
    put(home, ".onrails/profile.toml", TEXTS[0]);
    put(old, ".ai-dev-workflow/profile.toml", TEXTS[3]);
    put(project, "docs/profile.toml", TEXTS[1]);
    put(quiet, "docs/profile.toml", '[research]\nlocation = "repo"\n');
    return [{ home: tmp("onrails-moved-") }, { home }, { home: old }, { home, projectDir: project }, { home, projectDir: bare }, { home: old, projectDir: quiet }]
      .map((args) => scrub(m.readLibrarySetting(args), { home, old, project }));
  },
  checkPrivate: (m) => {
    const calls = [];
    const answer = (out) => (cmd, args) => {
      calls.push([cmd, ...args]);
      if (out instanceof Error) throw out;
      return out;
    };
    const results = [["owner/repo", "true\n"], ["owner/repo", "false"], ["owner/repo", "null"], ["owner/repo", new Error("gh failed\nmore")],
      ["owner", "true"], [5, "true"], ["owner/repo/extra", "true"], ["own er/repo", "true"]]
      .map(([repo, out]) => m.checkPrivate(repo, { run: answer(out) }));
    return { results, calls };
  },
  researchDestination: (m) => {
    const empty = tmp("onrails-moved-"), named = tmp("onrails-moved-");
    // A library that isn't owner/repo: checkPrivate refuses it before any gh call, so nothing reaches GitHub.
    put(named, ".onrails/profile.toml", '[research]\nlibrary = "not-a-repo"\n');
    const project = (text) => {
      const dir = tmp("onrails-moved-");
      if (text !== null) put(dir, "docs/profile.toml", text);
      return dir;
    };
    return [...PROFILES.map((p) => withHome(empty, () => m.researchDestination(project(p)))),
      ...PROFILES.slice(-2).map((p) => withHome(named, () => m.researchDestination(project(p))))];
  },
};

const NOTE = "set in your personal profile only";
const VOICE = "default_voice: not copied from your personal profile; set it per project";
const LIB = { library: "owner/repo" };
const GH = ["gh", "api", "repos/owner/repo", "--jq", ".private"];
const REPO = { location: "repo" };
const LOCATION = { setup: 'Set [research] location to "repo" or "private" in docs/profile.toml.' };
const LIBRARY = { setup: "Set [research] library to an accessible private repository in your personal profile." };
const BAD_LIBRARY = { ...LIBRARY, diagnostic: '"not-a-repo" is not owner/repo' };
const notRepo = (repo) => ({ ok: false, reason: `"${repo}" is not owner/repo` });
const WARNING = "<project>/docs/profile.toml sets [research] library or library_path. Ignored: they belong in <home>/.onrails/profile.toml only. Delete them from the project.";

// Recorded from research-library.mjs as it was before #1306 split it.
const RECORDED = {
  PERSONAL_KEYS: ["library", "library_path"],
  PERSONAL_NOTE: NOTE,
  VOICE_NOTE: VOICE,
  personalValues: [{ ...LIB, library_path: "~/lib" }, LIB, {}, LIB, LIB, LIB, {}],
  stripPersonal: [
    `[research]\n# library: ${NOTE}\n# library_path: ${NOTE}\nlocation = "private"\n`,
    `[research]\r\n# library: ${NOTE}\r\n[me]\r\n# input: ${NOTE}\r\n`,
    `[writing]\n# ${VOICE}\n[other]\nlibrary = "owner/repo"\n`,
    `# ${VOICE}\n# ${VOICE}\n["research"]\n# library: ${NOTE}\n# library_path: ${NOTE}\n`,
    `[research.sub]\nlibrary = "owner/repo"\n[research]\n# library: ${NOTE}\n`,
    `# ${VOICE}\n[[research]]\n# library: ${NOTE}\n`,
    "",
  ],
  personalProfilePath: [".onrails/profile.toml", ".ai-dev-workflow/profile.toml", ".onrails/profile.toml"],
  readLibrarySetting: [
    { library: "", library_path: "", warnings: [] },
    { ...LIB, library_path: "~/lib", warnings: [] },
    { ...LIB, library_path: "", warnings: [] },
    { ...LIB, library_path: "~/lib", warnings: [WARNING] },
    { ...LIB, library_path: "~/lib", warnings: [] },
    { ...LIB, library_path: "", warnings: [] },
  ],
  checkPrivate: {
    results: [
      { ok: true, reason: "owner/repo is private" },
      { ok: false, reason: "owner/repo is public. A research library must be private: research can name private projects. Nothing was captured." },
      { ok: false, reason: 'GitHub gave "null" for owner/repo.private, not true. Nothing was captured.' },
      { ok: false, reason: "couldn't confirm owner/repo is private (gh failed). Nothing was captured." },
      notRepo("owner"), notRepo(5), notRepo("owner/repo/extra"), notRepo("own er/repo"),
    ],
    calls: [GH, GH, GH, GH],
  },
  researchDestination: [REPO, REPO, REPO, REPO, REPO, REPO, REPO, LOCATION, LOCATION, LIBRARY, LIBRARY, BAD_LIBRARY, BAD_LIBRARY],
};

test("#1352: research-library.mjs re-exports exactly the names #1306 moved, each the moved file's own", () => {
  const reExported = Object.keys(library).filter((name) => [profile, destination].some((m) => name in m && m[name] === library[name]));
  assert.deepEqual(reExported.sort(), [...MOVED.keys()].sort());
  assert.deepEqual(Object.keys(RECORDED).sort(), [...MOVED.keys()].sort());
  for (const [name, home] of MOVED) assert.equal(library[name], home[name], name);
});

for (const [name, home] of MOVED) {
  test(`#1352: ${name} answers as before the split, from its new file and through research-library.mjs`, () => {
    assert.deepEqual(CASES[name](home), RECORDED[name]);
    assert.deepEqual(CASES[name](library), RECORDED[name]);
  });
}
