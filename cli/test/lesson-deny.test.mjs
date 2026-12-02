// Tests for the deny set behind `npx onrails lesson check --project` (#322): the project's own terms, from local files
// and local git only. Every fixture is a made-up project in a temp folder, with a made-up home folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { denySet, parseProfileMe, projectTerm } from "../src/lesson-deny.mjs";
import { hash } from "../src/files.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { watchOpens } from "./watch-opens.mjs";

const fs = createRequire(import.meta.url)("node:fs");
const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));
const unixLinks = { skip: process.platform === "win32" ? "symlinks need extra rights on Windows" : false };

// Runs git in dir as a made-up author, with a made-up home so no real git config is read.
function git(dir, args, { name = "Ada Quill", email = "ada@quill.test" } = {}) {
  const env = safeEnv({ HOME: tmp("onrails-gh-"), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email }, { cwd: dir });
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
}

// A git repo with the given files and symlinks (path to target), committed by author; the remote is set when given.
function repo(files, { remote, author, force = [], links = {} } = {}) {
  const dir = tmp("onrails-deny-");
  for (const [path, text] of Object.entries(files)) put(dir, path, text);
  for (const [path, target] of Object.entries(links)) {
    fs.mkdirSync(dirname(join(dir, path)), { recursive: true });
    fs.symlinkSync(target, join(dir, path));
  }
  git(dir, ["init", "-q"]);
  if (remote) git(dir, ["remote", "add", "origin", remote]);
  git(dir, ["add", "-A"]);
  if (force.length) git(dir, ["add", "-f", ...force]);
  git(dir, ["commit", "-q", "-m", "start"], author);
  return dir;
}

const terms = (dir, options = {}) => denySet(dir, { home: tmp("onrails-home-"), ...options });
const kindOf = (set, term) => set.get(term) ?? null;

test("denySet: the git remote's owner and repo, and every package.json name", () => {
  const dir = repo({
    "package.json": JSON.stringify({ name: "harbor-lamp" }),
    "packages/web/package.json": JSON.stringify({ name: "@quiet-otter/lamp-web" }),
  }, { remote: "git@github.com:quiet-otter/harbor-lamp.git" });
  const set = terms(dir);
  assert.equal(kindOf(set, "quiet-otter"), "git remote");
  assert.equal(kindOf(set, "harbor-lamp"), "git remote");
  assert.equal(kindOf(set, "otter"), "git remote");
  assert.equal(kindOf(set, "lamp-web"), "package name");
  assert.equal(kindOf(set, "web"), "package name");
});

test("denySet: capitalised names and title words in the docs, never a sentence's first word", () => {
  const dir = repo({
    "docs/vision.md": "# Lantern Hollow\n\nThe app keeps every Invoice in one place.\n",
    "docs/mvp.md": "# Scope\n\nShips with Pebble checkout.\n",
    "docs/decisions.md": "| 1 | Agreed with Marlo on the plan: (1) Then ship, b) Wait, said \"Hold on\". |\n",
    "docs/decisions/12-1.md": "# Decisions Pricing\n\n- **Why:** Wren asked for it, said Tamsin.\n",
  });
  const set = terms(dir);
  for (const term of ["lantern", "hollow", "invoice", "scope", "pricing", "pebble", "marlo", "tamsin"]) {
    assert.equal(kindOf(set, term), "docs", term);
  }
  for (const term of ["the", "ships", "agreed", "wren", "decisions", "then", "wait", "hold"]) assert.equal(kindOf(set, term), null, term);
});

test("denySet: [me] name and GitHub owner from docs/profile.toml, else from the home folder's profile", () => {
  const profile = (name, owner) => `[me]\nname = "${name}"\ngithub_owner = "${owner}"\n\n[me.signature]\nname = "Signed Only"\n`;
  const dir = repo({ "docs/profile.toml": profile("Odile Brask", "brask-works") });
  const set = terms(dir);
  for (const term of ["odile", "brask", "brask-works", "works"]) assert.equal(kindOf(set, term), "profile", term);
  assert.equal(kindOf(set, "signed"), null);
  const home = tmp("onrails-home-");
  put(home, ".onrails/profile.toml", profile("Pim Varga", "varga-dev"));
  const fallback = denySet(repo({ "a.txt": "x\n" }), { home });
  assert.equal(kindOf(fallback, "varga"), "profile");
  assert.equal(kindOf(fallback, "varga-dev"), "profile");
});

test("AC-1125-1: WHEN the project profile has only [identity] THEN the home name is denied", () => {
  const dir = repo({ "docs/profile.toml": '[identity]\ninput = "voice"\n' });
  const home = tmp("onrails-home-");
  put(home, ".onrails/profile.toml", '[me]\nname = "Pim Varga"\n');
  const set = denySet(dir, { home });
  assert.equal(kindOf(set, "pim"), "profile");
  assert.equal(kindOf(set, "varga"), "profile");
});

test("AC-1125-2: WHEN both profiles set [me] name THEN both names are denied", () => {
  const dir = repo({ "docs/profile.toml": '[me]\nname = "Odile Brask"\n' });
  const home = tmp("onrails-home-");
  put(home, ".onrails/profile.toml", '[me]\nname = "Pim Varga"\ngithub_owner = "varga-dev"\n');
  const set = denySet(dir, { home });
  for (const term of ["odile", "brask", "pim", "varga", "varga-dev"]) {
    assert.equal(kindOf(set, term), "profile", term);
  }
});

test("AC-1125-3: WHEN there is no project profile THEN the home-only deny set is unchanged", () => {
  const dir = tmp("onrails-deny-");
  git(dir, ["init", "-q"]);
  const home = tmp("onrails-home-");
  put(home, ".onrails/profile.toml", '[me]\nname = "Pim Varga"\ngithub_owner = "vargalab"\n');
  assert.deepEqual(denySet(dir, { home }), new Map([
    ["pim", "profile"],
    ["varga", "profile"],
    ["vargalab", "profile"],
  ]));
});

test("projectTerm: matches words from two large profiles", () => {
  const words = (prefix) => Array.from({ length: 80_000 }, (_, index) => prefix
    + [26 ** 3, 26 ** 2, 26, 1].map((place) => String.fromCharCode(97 + Math.floor(index / place) % 26)).join(""));
  const projectWords = words("qx");
  const homeWords = words("zx");
  const dir = tmp("onrails-deny-");
  git(dir, ["init", "-q"]);
  const home = tmp("onrails-home-");
  put(dir, "docs/profile.toml", `[me]\nname = "${projectWords.join(" ")}"\n`);
  put(home, ".onrails/profile.toml", `[me]\nname = "${homeWords.join(" ")}"\n`);
  const set = denySet(dir, { home, kitWords: new Set() });
  assert.equal(set.size, 160_000);
  assert.equal(projectTerm(`Try ${projectWords.at(-1)} first.`, set), "profile");
  assert.equal(projectTerm(`Try ${homeWords.at(-1)} first.`, set), "profile");
});

test("parseProfileMe: parses [me] with 40,000 blank lines in under 750 ms", () => {
  const dir = repo({ "docs/profile.toml": '[identity]\ninput = "voice"\n' });
  const home = tmp("onrails-home-");
  const profile = `[me]\nname = "Pim Varga"\n${"\n".repeat(40_000)}# End of profile\n`;
  put(home, ".onrails/profile.toml", profile);
  const started = performance.now();
  const values = parseProfileMe(profile);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 750, `profile scan took ${elapsed.toFixed(0)} ms`);
  assert.equal(values.get("name"), "Pim Varga");
  const set = denySet(dir, { home });
  assert.equal(projectTerm("Ask Varga first.", set), "profile");
});

test("denySet: git log author names, and each email's local part and domain", () => {
  const dir = repo({ "a.txt": "x\n" }, { author: { name: "Juno Castellan", email: "juno.c@fernway.dev" } });
  git(dir, ["commit", "-q", "--allow-empty", "-m", "bump"], { name: "dependabot[bot]", email: "bot@example.com" });
  const set = terms(dir);
  for (const term of ["juno", "castellan", "juno.c", "fernway", "fernway.dev"]) {
    assert.equal(kindOf(set, term), "git author", term);
  }
  assert.equal(kindOf(set, "dependabot"), null);
});

test("denySet: domains in tracked files, and variable names in .env.example", () => {
  const dir = repo({
    "src/api.ts": 'export const BASE = "https://api.tidewell.io/v1";\nconst help = "ops@saltmarsh.co.uk";\n',
    "src/docs.ts": 'const demo = "https://shop.example.com";\n',
    ".env.example": "TIDEWELL_API_KEY=\nexport SALT_MODE=on\n# NOT_A_NAME=1\n",
  });
  const set = terms(dir);
  assert.equal(kindOf(set, "tidewell"), "domain");
  assert.equal(kindOf(set, "saltmarsh"), "domain");
  assert.equal(kindOf(set, "example"), null);
  assert.equal(kindOf(set, "tidewell-api-key"), "env name");
  assert.equal(kindOf(set, "salt-mode"), "env name");
  assert.equal(kindOf(set, "not-a-name"), null);
});

test("denySet: a folder that isn't a git repo still gives its docs, and no error", () => {
  const dir = tmp("onrails-deny-");
  put(dir, "package.json", JSON.stringify({ name: "copperleaf" }));
  const set = terms(dir);
  assert.equal(kindOf(set, "copperleaf"), "package name");
});

test("AC-322-5: WHEN the fixture has .env and .env.local files THEN denySet never opens them", () => {
  const dir = repo({
    ".env": "PRIVATE_ONLY=https://envonly-host.io\n",
    ".env.local": "LOCAL_ONLY=https://localonly-host.io\n",
    ".gitignore": ".env\n.env.local\n",
    ".env.example": "PUBLIC_NAME=\n",
  }, { force: [".env", ".env.local"] });
  const { set, opened } = watchOpens([".env", ".env.local"].map((name) => resolve(dir, name)), () => terms(dir));
  assert.deepEqual(opened, []);
  for (const term of ["envonly-host", "localonly-host", "private-only", "local-only"]) assert.equal(kindOf(set, term), null);
  assert.equal(kindOf(set, "public-name"), "env name");
});

test("projectTerm: whole-word and case-blind, never part of a longer word", () => {
  const set = new Map([["garden", "git remote"], ["market-signal-token", "env name"]]);
  assert.equal(projectTerm("The GARDEN check failed.", set), "git remote");
  assert.equal(projectTerm("Ask about garden-web first.", set), "git remote");
  assert.equal(projectTerm("The gardener checked it.", set), null);
  assert.equal(projectTerm("Lost MARKET_SIGNAL_TOKEN on the branch.", set), "env name");
  assert.equal(projectTerm("Nothing here.", new Map()), null);
});

test("denySet: kit words leave the set, other common words stay", () => {
  const dir = repo({ "package.json": JSON.stringify({ name: "review-garden" }) }, { remote: "https://github.com/back/review.git" });
  const set = terms(dir, { kitWords: new Set(["review", "back"]) });
  assert.equal(kindOf(set, "review"), null);
  assert.equal(kindOf(set, "back"), null);
  assert.equal(kindOf(set, "garden"), "package name");
  assert.equal(kindOf(set, "review-garden"), "package name");
});

test("denySet: a camelCase name gives each part, and the parts joined by a hyphen and by a space", () => {
  const dir = repo({ "package.json": JSON.stringify({ name: "Tide4Lamp" }) }, { remote: "https://github.com/quiet-otter/ReviewGate.git" });
  const set = terms(dir, { kitWords: new Set(["review", "gate"]) });
  for (const term of ["reviewgate", "review-gate", "review gate"]) assert.equal(kindOf(set, term), "git remote", term);
  for (const term of ["tide4lamp", "tide", "lamp", "tide-4-lamp", "tide 4 lamp"]) assert.equal(kindOf(set, term), "package name", term);
  assert.equal(kindOf(set, "review"), null);
  assert.equal(projectTerm("The review  gate check failed.", set), "git remote");
  assert.equal(projectTerm("Ask about review-gate first.", set), "git remote");
  assert.equal(projectTerm("The review waited at the gate.", set), null);
});

test("projectTerm: a term matches its plural, and a plural term matches its singular", () => {
  const set = new Map([["notes", "git remote"], ["grant", "docs"], ["orders", "docs"], ["box", "domain"], ["classes", "docs"]]);
  assert.equal(projectTerm("The note check failed.", set), "git remote");
  assert.equal(projectTerm("The NOTES check failed.", set), "git remote");
  assert.equal(projectTerm("Ask about the grants first.", set), "docs");
  assert.equal(projectTerm("One order was lost.", set), "docs");
  assert.equal(projectTerm("Two boxes moved.", set), "domain");
  assert.equal(projectTerm("The class moved.", set), "docs");
  for (const text of ["It was noted.", "Not now.", "The grantee asked.", "The orderly queue."]) assert.equal(projectTerm(text, set), null, text);
});

test("denySet: a term whose singular or plural is a kit word leaves the set", () => {
  const dir = repo({ "package.json": JSON.stringify({ name: "builds" }) }, { remote: "https://github.com/quiet-otter/reviews.git" });
  const set = terms(dir, { kitWords: new Set(["build", "review", "reviews"]) });
  assert.equal(kindOf(set, "builds"), null);
  assert.equal(kindOf(set, "reviews"), null);
  assert.equal(projectTerm("The builds and reviews waited on the build review.", set), null);
});

test("denySet: a tracked link to .env, or from another file into .env, is never followed", unixLinks, () => {
  const dir = repo({ ".env": "RIVER_ONLY=https://envlink-host.io\n", ".gitignore": ".env\n" },
    { links: { ".env.example": ".env", "config/settings.txt": "../.env" } });
  const { set, opened } = watchOpens([resolve(dir, ".env")], () => terms(dir));
  assert.deepEqual(opened, []);
  for (const term of ["river-only", "envlink-host", "envlink-host.io"]) assert.equal(kindOf(set, term), null, term);
});

test("denySet: a link that leaves the project is never followed, and a link inside it is", unixLinks, () => {
  const outside = tmp("onrails-outside-");
  put(outside, "vision.md", "# Outsider Plume\n");
  put(outside, "links.md", "See https://farhost-plume.dev for more.\n");
  put(outside, "decisions/9-1.md", "# Distant Quarry\n");
  const dir = repo({ "notes/mvp-source.md": "# Inside Lumen\n" }, { links: {
    "docs/vision.md": join(outside, "vision.md"), "src/links.md": join(outside, "links.md"),
    "docs/decisions": join(outside, "decisions"), "docs/mvp.md": "../notes/mvp-source.md",
  } });
  const set = terms(dir);
  for (const term of ["outsider", "plume", "farhost-plume", "distant", "quarry"]) assert.equal(kindOf(set, term), null, term);
  for (const term of ["inside", "lumen"]) assert.equal(kindOf(set, term), "docs", term);
});

test("denySet: the home folder's profile is read through a link to a dotfiles folder, a link to a device is not", unixLinks, () => {
  const dotfiles = tmp("onrails-dotfiles-");
  put(dotfiles, "profile.toml", `[me]\nname = "Ines Corvo"\ngithub_owner = "corvo-lab"\n`);
  const home = tmp("onrails-home-");
  fs.mkdirSync(join(home, ".onrails"));
  fs.symlinkSync(join(dotfiles, "profile.toml"), join(home, ".onrails/profile.toml"));
  const project = repo({ "a.txt": "x\n" });
  assert.equal(kindOf(denySet(project, { home }), "corvo"), "profile");
  const devHome = tmp("onrails-home-");
  fs.mkdirSync(join(devHome, ".onrails"));
  fs.symlinkSync("/dev/zero", join(devHome, ".onrails/profile.toml"));
  const { opened } = watchOpens(["/dev/zero"], () => denySet(project, { home: devHome }));
  assert.deepEqual(opened, []);
});

// A home folder whose .onrails/profile.toml links to dir/name/profile.toml, which holds a made-up [me] name (#1128).
function linkedHome(dir, name) {
  put(dir, `${name}/profile.toml`, `[me]\nname = "Ines Corvo"\ngithub_owner = "corvo-lab"\n`);
  const home = tmp("onrails-home-");
  fs.mkdirSync(join(home, ".onrails"));
  fs.symlinkSync(join(dir, name, "profile.toml"), join(home, ".onrails/profile.toml"));
  return { home, target: join(dir, name, "profile.toml") };
}

test("AC-1128-1: WHEN ~/.onrails/profile.toml links to a file inside a protected folder THEN it is not opened and the scan still runs without it", unixLinks, () => {
  const project = repo({ "docs/vision.md": "# Pebble\n" });
  const homes = [".env.d", ".envrc.d", "prod.env", "config.env.production", ".ENV.d"].map((name) => linkedHome(tmp("onrails-secret-"), name));
  // A chain: the profile links into a dotfiles folder whose file links on into .env.d.
  const chain = linkedHome(tmp("onrails-secret-"), ".env.d");
  const dotfiles = tmp("onrails-dotfiles-");
  fs.symlinkSync(chain.target, join(dotfiles, "profile.toml"));
  fs.rmSync(join(chain.home, ".onrails/profile.toml"));
  fs.symlinkSync(join(dotfiles, "profile.toml"), join(chain.home, ".onrails/profile.toml"));
  // The whole onRails folder links into a protected folder, with a plain profile.toml inside.
  const outer = tmp("onrails-secret-");
  put(outer, ".env.d/onrails/profile.toml", `[me]\nname = "Ines Corvo"\n`);
  const folderHome = tmp("onrails-home-");
  fs.symlinkSync(join(outer, ".env.d/onrails"), join(folderHome, ".onrails"));
  const cases = [...homes, chain, { home: folderHome, target: join(outer, ".env.d/onrails/profile.toml") }];
  for (const { home, target } of cases) {
    const { set, opened } = watchOpens([target], () => denySet(project, { home }));
    assert.deepEqual(opened, [], target);
    assert.equal(kindOf(set, "corvo"), null, target);
    assert.equal(kindOf(set, "pebble"), "docs", target);
  }
});

test("#1128 review: WHEN the home folder sits under a folder named like .env THEN its plain profile's [me] names are still denied, and a link into ~/.env.d/ is still refused", unixLinks, () => {
  const project = repo({ "docs/vision.md": "# Pebble\n" });
  const home = join(tmp("onrails-under-"), "x.env", "home");
  put(home, ".onrails/profile.toml", `[me]\nname = "Ines Corvo"\ngithub_owner = "corvo-lab"\n`);
  for (const term of ["ines", "corvo", "corvo-lab"]) assert.equal(kindOf(denySet(project, { home }), term), "profile", term);
  const linked = join(tmp("onrails-under-"), "x.env", "home");
  const { target } = linkedHome(linked, ".env.d");
  fs.rmSync(join(linked, ".onrails"), { recursive: true, force: true });
  fs.mkdirSync(join(linked, ".onrails"));
  fs.symlinkSync(target, join(linked, ".onrails/profile.toml"));
  const { set, opened } = watchOpens([target], () => denySet(project, { home: linked }));
  assert.deepEqual(opened, []);
  assert.equal(kindOf(set, "corvo"), null);
  assert.equal(kindOf(set, "pebble"), "docs");
});

// Runs build with fs[name] replaced by wrap(real), and puts it back after.
function withFs(name, wrap, build) {
  const real = fs[name];
  fs[name] = wrap(real);
  syncBuiltinESMExports();
  try {
    return build();
  } finally {
    fs[name] = real;
    syncBuiltinESMExports();
  }
}

test("#1128 review: WHEN a folder on the profile's path is swapped for a link into .env.d/ after the check THEN the file inside it is never read", unixLinks, () => {
  const project = repo({ "docs/vision.md": "# Pebble\n" });
  // With /proc (Linux) and without it (the device and inode check elsewhere).
  for (const noProc of [false, true]) {
    const base = fs.realpathSync(tmp("onrails-race-"));
    put(base, "dotfiles/onrails/profile.toml", `[me]\nname = "Ines Corvo"\n`);
    put(base, ".env.d/profile.toml", `[me]\nname = "Secret Pell"\n`);
    const home = tmp("onrails-home-");
    fs.mkdirSync(join(home, ".onrails"));
    const named = join(base, "dotfiles/onrails/profile.toml");
    fs.symlinkSync(named, join(home, ".onrails/profile.toml"));
    // lstat runs between the path check and the open: swap the folder there, once.
    let swapped = false;
    const swap = (lstat) => (path, ...rest) => {
      if (!swapped && path === named) {
        swapped = true;
        fs.renameSync(join(base, "dotfiles/onrails"), join(base, "dotfiles/onrails-old"));
        fs.symlinkSync(join(base, ".env.d"), join(base, "dotfiles/onrails"));
      }
      return lstat(path, ...rest);
    };
    const noLink = (readlink) => (path, ...rest) => {
      if (noProc && String(path).startsWith("/proc/self/fd/")) throw Object.assign(new Error("no /proc"), { code: "ENOENT" });
      return readlink(path, ...rest);
    };
    const set = withFs("readlinkSync", noLink, () => withFs("lstatSync", swap, () => denySet(project, { home })));
    assert.ok(swapped, "the swap ran");
    for (const term of ["secret", "pell"]) assert.equal(kindOf(set, term), null, `${noProc ? "no /proc" : "/proc"}: ${term}`);
    assert.equal(kindOf(set, "pebble"), "docs");
  }
});

test("AC-1128-2: WHEN it links to an ordinary file in a dotfiles folder THEN its [me] names are still denied", unixLinks, () => {
  const project = repo({ "a.txt": "x\n" });
  for (const name of ["dotfiles/onrails", ".dotfiles/.environment", "env-tools", "envoy.d"]) {
    const { home } = linkedHome(tmp("onrails-dotfiles-"), name);
    const set = denySet(project, { home });
    for (const term of ["ines", "corvo", "corvo-lab"]) assert.equal(kindOf(set, term), "profile", `${name}: ${term}`);
  }
});

test("denySet: a tracked link to a device is skipped at once and never opened", unixLinks, () => {
  const folder = tmp("onrails-lesson-");
  put(folder, "lesson.json", JSON.stringify({ lesson: "x" }));
  const dir = repo({ "docs/vision.md": "# Pebble\n" }, { links: { "zero.txt": "/dev/zero", "docs/mvp.md": "/dev/zero" } });
  // The CLI first, in a child with a time limit: a read of the device would never end.
  const r = spawnSync(process.execPath, [CLI, "lesson", "check", join(folder, "lesson.json"), "--project", dir],
    { encoding: "utf8", env: safeEnv({ HOME: folder, USERPROFILE: folder }), timeout: 20000 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /^Lesson refused:/);
  const started = Date.now();
  const { set, opened } = watchOpens(["/dev/zero"], () => terms(dir));
  assert.deepEqual(opened, []);
  assert.equal(kindOf(set, "pebble"), "docs");
  assert.ok(Date.now() - started < 5000, "finished fast");
});

test("denySet: an example label is reserved, and a host only in a file the kit ships unchanged is skipped", () => {
  const kitText = "Docs: https://docs.kitonly-host.dev and https://shared-host.dev\n";
  const dir = repo({
    ".agents/skills/demo/SKILL.md": kitText,
    ".claude/settings.json": `{"note": "https://edited-host.dev"}\n`,
    "src/api.ts": 'const a = "https://shared-host.dev";\nconst b = "https://app.example.workers.dev";\n',
  });
  const kitFiles = { ".agents/skills/demo/SKILL.md": hash(Buffer.from(kitText)), ".claude/settings.json": "0".repeat(64) };
  const set = terms(dir, { kitFiles });
  for (const term of ["kitonly-host", "example", "workers", "example.workers.dev"]) assert.equal(kindOf(set, term), null, term);
  assert.equal(kindOf(set, "shared-host"), "domain");
  assert.equal(kindOf(set, "edited-host"), "domain");
});

test("AC-392-3: WHEN a doc is over 1 MB THEN it adds nothing, and a doc just under the cap still does", () => {
  const dir = repo({ "docs/vision.md": `# Bramblecot\n${"x\n".repeat(512 * 1024)}`,
    "docs/mvp.md": `# Quillfern\n${"x\n".repeat(500 * 1024)}` });
  const set = terms(dir);
  assert.equal(kindOf(set, "bramblecot"), null);
  assert.equal(kindOf(set, "quillfern"), "docs");
});

test("AC-392-3: WHEN a doc inside the project is a named pipe THEN it is skipped at once and never opened", unixLinks, () => {
  const dir = repo({ "docs/mvp.md": "# Pebble\n" }, { links: { "docs/decisions.md": "vision.md" } });
  const fifo = join(dir, "docs/vision.md");
  const folder = tmp("onrails-lesson-");
  const env = safeEnv({ HOME: folder, USERPROFILE: folder });
  assert.equal(spawnSync("mkfifo", [fifo], { env }).status, 0);
  put(folder, "lesson.json", JSON.stringify({ lesson: "x" }));
  // The CLI first, in a child with a time limit: opening a pipe that has no writer waits for one.
  const r = spawnSync(process.execPath, [CLI, "lesson", "check", join(folder, "lesson.json"), "--project", dir],
    { encoding: "utf8", env, timeout: 20000 });
  assert.equal(r.signal, null, "the check waited on the pipe");
  assert.equal(r.status, 1, r.stderr);
  const { set, opened } = watchOpens([fifo], () => terms(dir));
  assert.deepEqual(opened, []);
  assert.equal(kindOf(set, "pebble"), "docs");
});

test("AC-392-4: WHEN a tracked .envrc or .env-local holds a host THEN it adds nothing and is never opened", () => {
  const dir = repo({
    ".envrc": "export RC_ONLY=https://envrc-host.io\n",
    ".env-local": "DASH_ONLY=https://dashlocal-host.io\n",
    "config/.envrc.private": "PRIVATE_RC=https://rcprivate-host.io\n",
    ".env.example": "PUBLIC_NAME=\n",
  });
  const banned = [".envrc", ".env-local", "config/.envrc.private"].map((name) => resolve(dir, name));
  const { set, opened } = watchOpens(banned, () => terms(dir));
  assert.deepEqual(opened, []);
  for (const term of ["envrc-host", "dashlocal-host", "rcprivate-host", "rc-only", "dash-only"]) assert.equal(kindOf(set, term), null, term);
  assert.equal(kindOf(set, "public-name"), "env name");
});
