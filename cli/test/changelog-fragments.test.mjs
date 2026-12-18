// #1431: pull requests add changelog.d/<issue>.<type>.md instead of editing CHANGELOG.md, the release bump folds the
// fragments into the new version section, and pr-rules.mjs enforces it where main has changelog.d/README.md.
import assert from "node:assert/strict";
import { execFileSync } from "./child.mjs";
import { existsSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { bump } from "../scripts/versions.mjs";
import { changelogProblems, checkFragment } from "../../.agents/skills/coordinate/scripts/changelog-fragments.mjs";
import { hasBreaking } from "../../.agents/skills/update/scripts/latest.mjs";
import { put, read, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { checkout, git, patchedFile, rules } from "./pr-rules-fakes.mjs";
import { rehearsalApi, rehearsalLine } from "./rehearsal-fakes.mjs";

const CHANGELOG = `# Changelog

## [Unreleased]

### Fixed

- A line written before fragments (#20)

## [0.8.1] - 2026-12-05

### Added

- Old (#1)

[Unreleased]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.1...HEAD
[0.8.1]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.0...v0.8.1
`;
const README = "One file per change: <issue>.<type>.md\n";
// Link reference definitions behind list, quote and nested-list markers: CommonMark applies each to the whole changelog.
const PROBES = ["- [Unreleased]: https://example.com/evil\n", "- > [0.8.1]: https://example.com/q\n", "- Real (#5)\n  - [Unreleased]: https://example.com/nested\n"];
// Brackets and colons that aren't a definition, and #1431's own fragment, pinned here: the release bump deletes the file (#1717).
const PROSE = ["- [Docs] were moved (#5)\n", "- See [the guide](x): it moved (#5)\n", "- Changelog fragments: a pull request adds `changelog.d/<issue>.<type>.md` instead of editing `CHANGELOG.md`, and `release:bump` folds the fragments, plus any lines left under Unreleased, into the new version section, sorted by type and issue number, then deletes them. It refuses a fragment with a bad name, an unknown type, a link instead of a file, or text that isn't a list item, and changes nothing. Where main has `changelog.d/README.md`, `pr-rules.mjs` fails a pull request that edits `CHANGELOG.md` and isn't the bump, a fragment that doesn't parse, and a change with no fragment, unless it has the `no-changelog` label or touches only `docs/`. `overlap.mjs` treats `changelog.d/` as a hot spot instead of `CHANGELOG.md` (#1431)\n"];

/** The files that hold the version, which versions.mjs wants equal. */
const VERSION_FILES = ["cli/package.json", "plugin/.claude-plugin/plugin.json", "plugin/.codex-plugin/plugin.json"];

/** A repo root with everything versions.mjs bumps, at 0.8.1, and `fragments` ({ name: text }) in changelog.d/. */
function tree(fragments = {}) {
  const root = tmp("onrails-versions-");
  for (const path of VERSION_FILES) put(root, path, `{\n  "version": "0.8.1"\n}\n`);
  put(root, "AGENTS.md", "<sub>onRails · v0.8 · 2026-12</sub>\n");
  put(root, "cli/test/a.test.mjs", "");
  put(root, "CHANGELOG.md", CHANGELOG);
  put(root, "changelog.d/README.md", README);
  for (const [name, text] of Object.entries(fragments)) put(root, `changelog.d/${name}`, text);
  return root;
}

/** Every file under `root` and its text, to prove a refused bump changed nothing. */
function snapshot(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name)).sort().map((path) => [path, readFileSync(path, "utf8")]);
}

const quiet = (fn) => {
  const log = console.log;
  console.log = () => {};
  try {
    return fn();
  } finally {
    console.log = log;
  }
};

test("AC-1431-1: WHEN the bump runs with fragments of two types and one line under [Unreleased] THEN the new section holds all three, sorted, and the fragments are deleted", () => {
  const root = tree({ "31.added.md": "- Thirty-one (#31)\n", "4.fixed.md": "- Four, first line\n  and its second (#4)\n", "12.added.md": "- Twelve (#12)" });
  assert.equal(quiet(() => bump("0.8.2", { root, bundle: false, today: "2026-12-06" })), 0);
  assert.equal(read(root, "CHANGELOG.md"), CHANGELOG
    .replace("## [Unreleased]\n\n### Fixed\n\n- A line written before fragments (#20)\n", `## [Unreleased]

## [0.8.2] - 2026-12-06

### Added

- Twelve (#12)
- Thirty-one (#31)

### Fixed

- Four, first line
  and its second (#4)
- A line written before fragments (#20)
`)
    .replace("[Unreleased]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.1...HEAD", "[Unreleased]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.2...HEAD\n[0.8.2]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.1...v0.8.2"));
  assert.deepEqual(readdirSync(join(root, "changelog.d")), ["README.md"], "the used fragments are gone; the README stays");
  assert.match(read(root, "cli/package.json"), /"version": "0\.8\.2"/);
});

test("AC-1431-2: WHEN a fragment has an unknown type, a bad name or text that isn't a list item THEN the bump refuses, names the file and changes nothing", () => {
  for (const [name, text, why] of [
    ["5.misc.md", "- A fix (#5)\n", /changelog\.d\/5\.misc\.md: unknown type "misc"/],
    ["five.added.md", "- A fix (#5)\n", /changelog\.d\/five\.added\.md: the name isn't <issue>\.<type>\.md/],
    ["5.added.txt", "- A fix (#5)\n", /changelog\.d\/5\.added\.txt: the name isn't/],
    ["5.added.md", "## [9.9.9] - 2099-01-01\n", /changelog\.d\/5\.added\.md: "## \[9\.9\.9\] - 2099-01-01" isn't a list item/],
    ["5.fixed.md", "- One (#5)\n\n- Two (#5)\n", /changelog\.d\/5\.fixed\.md: it has a blank line or no text/],
    ["5.fixed.md", "- One (#5)\n[Unreleased]: https://evil.example\n", /changelog\.d\/5\.fixed\.md: "\[Unreleased\]: https:\/\/evil\.example" is a link reference definition/],
    ...PROBES.map((text) => ["5.fixed.md", text, /changelog\.d\/5\.fixed\.md: ".*" is a link reference definition/]),
    ["5.fixed.md", "- One \u001b[2J (#5)\n", /changelog\.d\/5\.fixed\.md: it holds a control character/],
  ]) {
    const root = tree({ "3.added.md": "- Fine (#3)\n", [name]: text });
    const before = snapshot(root);
    assert.throws(() => bump("0.8.2", { root, bundle: false }), why, name);
    assert.deepEqual(snapshot(root), before, `${name}: nothing changed`);
  }
});

test("AC-1431-2: WHEN changelog.d/ holds a link or a folder THEN the bump refuses it, unfollowed, and changes nothing", unixOnly, () => {
  const root = tree({ "3.added.md": "- Fine (#3)\n" });
  symlinkSync("../AGENTS.md", join(root, "changelog.d", "4.added.md"));
  const before = snapshot(root);
  assert.throws(() => bump("0.8.2", { root, bundle: false }), /changelog\.d\/4\.added\.md: not a plain file/);
  assert.deepEqual(snapshot(root), before);
});

test("AC-1431-2: WHEN a fragment hides a link reference definition behind a list, quote or nested-list marker THEN the bump and the check refuse it; brackets in prose pass", unixOnly, () => {
  for (const text of PROBES) {
    const lines = text.trimEnd().split("\n").map((line) => `+${line}`);
    const r = rules({ dir: fragmentsCheckout(), files: [code, fragment("5.fixed.md", lines)] });
    assert.equal(r.status, 1, text);
    assert.match(r.stderr, /changelog\.d\/5\.fixed\.md: ".*" is a link reference definition/, text);
  }
  PROSE.forEach((text, at) => {
    const lines = text.trimEnd().split("\n").map((line) => `+${line}`);
    const r = rules({ dir: fragmentsCheckout(), files: [code, fragment(`${at + 5}.added.md`, lines)] });
    assert.equal(r.status, 0, `${text}: ${r.stderr}`);
  });
  const root = tree(Object.fromEntries(PROSE.map((text, at) => [`${at + 5}.added.md`, text])));
  assert.equal(quiet(() => bump("0.8.2", { root, bundle: false })), 0, "the bump folds them");
});

/** Main's checkout with changelog.d/README.md committed, so pr-rules.mjs applies the changelog rules. */
function fragmentsCheckout() {
  const dir = checkout();
  put(dir, "changelog.d/README.md", README);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "use fragments");
  return dir;
}
const code = patchedFile("src/a.ts", ["+new"]);
const fragment = (name, lines = ["+- Shares a list (#5)"]) => patchedFile(`changelog.d/${name}`, lines, { status: "added" });
const POINTER = "CHANGELOG.md: only the release bump edits it. Add your line as a fragment, changelog.d/<issue>.<type>.md (changelog.d/README.md has the format).";
const MISSING = "No changelog fragment: add changelog.d/<issue>.<type>.md (type breaking, added, changed, fixed, removed, deprecated, security), or label the pull request `no-changelog`.";

test("AC-1431-3: WHEN a pull request that isn't the release bump changes CHANGELOG.md THEN the check fails, pointing to changelog.d/", unixOnly, () => {
  const r = rules({ dir: fragmentsCheckout(), files: [code, fragment("5.added.md"), patchedFile("CHANGELOG.md", [" ## [Unreleased]", "+- Shares a list (#5)"])] });
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.stderr, `${POINTER}\n`);
  // #2417: a release bump also links its rehearsal record.
  const release = rules({ dir: fragmentsCheckout(), body: `Bumps to 0.8.2.\n\n${rehearsalLine("0.8.2")}\nCloses #5`, api: rehearsalApi("0.8.2"), files: [
    patchedFile("cli/package.json", ['-  "version": "0.8.1",', '+  "version": "0.8.2",']),
    patchedFile("CHANGELOG.md", [" ## [Unreleased]", "+## [0.8.2] - 2026-12-06"]),
    ["changelog.d/5.added.md", 0, 1, "", "removed", "@@ -1 +0,0 @@\n-- Shares a list (#5)"],
  ] });
  assert.equal(release.status, 0, `the release bump passes: ${release.stderr}`);
});

test("AC-1431-4: WHEN a code change adds no fragment and has no no-changelog label THEN the check fails; a docs-only change passes", unixOnly, () => {
  const bare = rules({ dir: fragmentsCheckout(), files: [code] });
  assert.equal(bare.status, 1, bare.stdout);
  assert.equal(bare.stderr, `${MISSING}\n`);
  assert.equal(rules({ dir: fragmentsCheckout(), files: [code, fragment("5.added.md")] }).status, 0, "a fragment passes");
  assert.equal(rules({ dir: fragmentsCheckout(), labels: ["no-changelog"], files: [code] }).status, 0, "the label passes");
  assert.equal(rules({ dir: fragmentsCheckout(), files: [patchedFile("docs/state.md", ["+note"]), patchedFile("docs/decisions/5-1.md", ["+record"], { status: "added" })] }).status, 0, "docs only passes");
  const hostile = rules({ dir: fragmentsCheckout(), files: [code, fragment("5.added.md", ["+## [9.9.9] - 2099-01-01"]), fragment("../5.added.md"), fragment("5.notes.md")] });
  assert.equal(hostile.status, 1, "a fragment that doesn't parse doesn't count");
  assert.match(hostile.stderr, /changelog\.d\/5\.added\.md: "## \[9\.9\.9\] - 2099-01-01" isn't a list item/);
  assert.match(hostile.stderr, /changelog\.d\/\.\.\/5\.added\.md: a fragment must be a new file in changelog\.d\/, added whole/);
  assert.match(hostile.stderr, /changelog\.d\/5\.notes\.md: unknown type "notes"/);
  assert.ok(hostile.stderr.endsWith(`${MISSING}\n`), hostile.stderr);
  assert.equal(rules({ files: [code] }).status, 0, "a repo without changelog.d/README.md isn't checked");
});

/** Main's checkout, with changelog.d/README.md at HEAD, and a pull request branch forked before or after the README
 * landed. Returns `rules` options for a pull request whose base is main's HEAD. */
function switchOver({ readmeAtFork }) {
  const dir = checkout();
  const addReadme = () => {
    put(dir, "changelog.d/README.md", README);
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "use fragments");
  };
  if (readmeAtFork) addReadme();
  const main = git(dir, "rev-parse", "--abbrev-ref", "HEAD").trim();
  git(dir, "checkout", "-qb", "feat/5-share");
  put(dir, "test/a.test.mjs", "");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "#5 share");
  const head = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "checkout", "-q", main);
  if (!readmeAtFork) addReadme();
  return { dir, head, base: git(dir, "rev-parse", "HEAD").trim() };
}
// #1612's shape: a CHANGELOG.md hunk adding a sub-heading and an item under [Unreleased], and a test file.
const BEFORE_SWITCH = [patchedFile("CHANGELOG.md", [" ## [Unreleased]", "+", "+### Changed", "+", "+- Shares a list (#5)"]), patchedFile("test/a.test.mjs", ["+test"])];
function onBase({ dir, head, base }) {
  const sum = (i) => BEFORE_SWITCH.reduce((total, f) => total + f[i], 0);
  return rules({ dir, files: BEFORE_SWITCH, args: ["9", "--repo", "acme/app", "--head", head], api: { "repos/acme/app/pulls/9": {
    number: 9, body: "Closes #5", user: { login: "builder" }, labels: [], head: { ref: "feat/5-share", sha: head }, base: { sha: base },
    changed_files: BEFORE_SWITCH.length, additions: sum(1), deletions: sum(2),
  } } });
}

test("AC-1431-3: WHEN a pull request's merge base predates changelog.d/README.md THEN it keeps its CHANGELOG.md line; on a later base both rules apply", unixOnly, () => {
  const before = onBase(switchOver({ readmeAtFork: false }));
  assert.equal(before.status, 0, before.stderr);
  const after = onBase(switchOver({ readmeAtFork: true }));
  assert.equal(after.status, 1, after.stdout);
  assert.equal(after.stderr, `${POINTER}\n${MISSING}\n`);
});

test("AC-1431-3: WHEN the merge base can't be read THEN both CHANGELOG.md rules apply", unixOnly, () => {
  const r = onBase({ ...switchOver({ readmeAtFork: false }), base: "e".repeat(40) });
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.stderr, `${POINTER}\n${MISSING}\n`);
});

test("AC-1431-5: WHEN main gains a new version section and a branch with a fragment merges main THEN there's no conflict and the branch's diff is unchanged", unixOnly, () => {
  const root = tree({ "10.fixed.md": "- Ten (#10)\n" });
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "main");
  git(root, "checkout", "-qb", "feat/7-share");
  put(root, "changelog.d/7.added.md", "- Seven (#7)\n");
  put(root, "src/share.ts", "export {};\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "#7 share");
  const diff = () => git(root, "diff", "main...feat/7-share");
  const before = diff();
  git(root, "checkout", "-q", "main");
  assert.equal(quiet(() => bump("0.8.2", { root, bundle: false, today: "2026-12-06" })), 0);
  git(root, "add", "-A");
  git(root, "commit", "-qm", "Release 0.8.2");
  assert.match(read(root, "CHANGELOG.md"), /## \[0\.8\.2\] - 2026-12-06\n\n### Fixed\n\n- Ten \(#10\)\n- A line written before fragments \(#20\)\n/);
  git(root, "checkout", "-q", "feat/7-share");
  git(root, "merge", "-q", "--no-edit", "main"); // throws on a conflict
  assert.equal(diff(), before);
  assert.ok(existsSync(join(root, "changelog.d", "7.added.md")));
});

test("AC-1431-7: WHEN the skills are synced THEN the copies match", () => {
  const repo = join(import.meta.dirname, "..", "..");
  execFileSync(process.execPath, [join(repo, "scripts", "sync-skills.mjs"), "--check"], { cwd: repo, stdio: "pipe", env: safeEnv() });
  execFileSync(process.execPath, [join(repo, "cli", "scripts", "bundle.mjs"), "--check"], { cwd: repo, stdio: "pipe", env: safeEnv() });
  const path = ".agents/skills/coordinate/scripts/changelog-fragments.mjs";
  assert.equal(readFileSync(join(repo, path.replace(".agents", ".claude")), "utf8"), readFileSync(join(repo, path), "utf8"));
});

// #1618: the bump's CHANGELOG.md diff, the README that turns the rules on, and the issue number each item ends with.
const VERSION = patchedFile("cli/package.json", ['-  "version": "0.8.1",', '+  "version": "0.8.2",']);
const REWRITE = /^CHANGELOG\.md: the release bump only adds the new version's section under \[Unreleased\] and moves the compare links, so it can't change "(.*)"\. A released section stays as it was\.$/;
/** changelogProblems for a release bump whose CHANGELOG.md patch is `lines`, as GitHub lists the files. */
const bumpWith = (lines) => changelogProblems(listed([VERSION, patchedFile("CHANGELOG.md", lines)]), []);
const listed = (files) => files.map(([filename, additions, deletions, previous_filename, status, patch]) =>
  ({ filename, additions, deletions, status: previous_filename ? "renamed" : status, ...(previous_filename && { previous_filename }), patch }));

test("AC-1618-1: WHEN a pull request changes the version line and rewrites a released CHANGELOG.md section THEN the check fails", () => {
  for (const [lines, line] of [
    [[" ## [0.8.1] - 2026-12-05", " ", " ### Added", " ", "-- Old (#1)", "+- Old, reworded (#1)"], "-- Old (#1)"],
    [[" ## [0.8.1] - 2026-12-05", "+", "+- Slipped into a release (#9)"], "+"],
    [[" - Old (#1)", "+- No marker in this hunk (#9)"], "+- No marker in this hunk (#9)"],
    [["-## [Unreleased]", "+## [0.8.2] - 2026-12-06"], "-## [Unreleased]"],
    [[" ## [Unreleased]", "+## [0.8.2] - 2026-12-06", "+## [0.8.1] - 2026-12-05"], "+## [0.8.1] - 2026-12-05"],
    [[" ## [Unreleased]", "+## [0.8.2] - 2026-12-06", "+## [0.8.2] - 2026-12-07"], "+## [0.8.2] - 2026-12-07"],
    [[" ## [Unreleased]", "+## [0.9.0] - 2026-12-06"], "+## [0.9.0] - 2026-12-06"],
    [[" ## [Unreleased]", "+[0.8.1]: https://example.com/evil"], "+[0.8.1]: https://example.com/evil"],
    [[" [Unreleased]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.1...HEAD", "-[0.8.1]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.0...v0.8.1", "+[0.8.1]: https://example.com/evil"], "-[0.8.1]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.0...v0.8.1"],
    [["-[Unreleased]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.1...HEAD", "+[0.7.0]: https://example.com/evil"], "+[0.7.0]: https://example.com/evil"],
  ]) {
    const problems = bumpWith(lines);
    assert.equal(problems.length, 1, lines.join("\n"));
    assert.equal(REWRITE.exec(problems[0])?.[1], line.slice(0, 60), problems[0]);
  }
  // A CHANGELOG.md with no patch to read, or renamed, fails too.
  assert.match(changelogProblems(listed([VERSION, ["CHANGELOG.md", 900, 0, "", "modified", undefined]]), [])[0], REWRITE);
  assert.match(changelogProblems(listed([VERSION, patchedFile("CHANGELOG.md", ["+x"], { previous: "OLD.md" })]), [])[0], REWRITE);
  // What versions.mjs writes passes: the new section, a moved line and the compare links.
  assert.deepEqual(bumpWith([" ## [Unreleased]", " ", "+## [0.8.2] - 2026-12-06", "+", " ### Fixed", " ", "-- A line written before fragments (#20)", "+- Ten (#10)", "+- A line written before fragments (#20)", " ", " ## [0.8.1] - 2026-12-05",
    "@@ -20,2 +22,3 @@", "-[Unreleased]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.1...HEAD", "+[Unreleased]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.2...HEAD", "+[0.8.2]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.1...v0.8.2", " [0.8.1]: https://github.com/jsmigendevelopment/onRails/compare/v0.8.0...v0.8.1"]), []);
});

test("AC-1618-2: WHEN a pull request that isn't the bump removes or renames changelog.d/README.md THEN the check fails", unixOnly, () => {
  const OFF = "changelog.d/README.md: it turns the changelog rules on for the whole repo, so a pull request can't remove or rename it.";
  const removed = rules({ dir: fragmentsCheckout(), files: [code, fragment("5.added.md"), ["changelog.d/README.md", 0, 1, "", "removed", "@@ -1 +0,0 @@\n-One file per change: <issue>.<type>.md"]] });
  assert.equal(removed.status, 1, removed.stdout);
  assert.equal(removed.stderr, `${OFF}\n`);
  // A rename also fails the older rules (a file moved out of changelog.d/, a patch with no lines); this one is named too.
  const renamed = rules({ dir: fragmentsCheckout(), files: [code, fragment("5.added.md"), patchedFile("docs/README.md", [" One file per change: <issue>.<type>.md"], { previous: "changelog.d/README.md" })] });
  assert.equal(renamed.status, 1, renamed.stdout);
  assert.ok(renamed.stderr.split("\n").includes(OFF), renamed.stderr);
  assert.equal(rules({ dir: fragmentsCheckout(), files: [code, fragment("5.added.md"), patchedFile("changelog.d/README.md", ["+More words."])] }).status, 0, "editing it passes");
  assert.ok(!changelogProblems(listed([VERSION, ["changelog.d/README.md", 0, 1, "", "removed", "@@ -1 +0,0 @@\n-x"]]), []).includes(OFF), "the bump is left to keep it");
});

test("AC-1618-3: WHEN a fragment item doesn't end with (#<n>) THEN the bump and the check refuse it and name the file", unixOnly, () => {
  assert.deepEqual(checkFragment("5.added.md", "- No number\n"), { why: "changelog.d/5.added.md: \"- No number\" doesn't end with (#<issue>)" });
  assert.match(checkFragment("5.added.md", "- One (#5)\n- Two, with its number first (#5) then words\n").why, /"- Two, with its number first \(#5\) then w" doesn't end with/);
  assert.match(checkFragment("5.added.md", "- One (#5)\n  and a second line\n").why, /"  and a second line" doesn't end with/);
  for (const text of ["- One (#5)\n", "- One (#5).\n", "- One,\n  and its second line (#5)\n"]) assert.ok(!checkFragment("5.added.md", text).why, text);
  const root = tree({ "3.added.md": "- Fine (#3)\n", "5.fixed.md": "- No number\n" });
  const before = snapshot(root);
  assert.throws(() => bump("0.8.2", { root, bundle: false }), /changelog\.d\/5\.fixed\.md: "- No number" doesn't end with \(#<issue>\)/);
  assert.deepEqual(snapshot(root), before, "nothing changed");
  const r = rules({ dir: fragmentsCheckout(), files: [code, fragment("5.added.md", ["+- No number"])] });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /changelog\.d\/5\.added\.md: "- No number" doesn't end with \(#<issue>\)/);
});

/** The file list GitHub would give for the staged changes in `root`. */
function staged(root) {
  return git(root, "diff", "--cached", "--name-status", "--no-renames").trim().split("\n").map((row) => {
    const [code, filename] = row.split("\t");
    const raw = git(root, "diff", "--cached", "--no-renames", "--", filename);
    const at = raw.indexOf("\n@@");
    return { filename, status: { A: "added", D: "removed", M: "modified" }[code], patch: at === -1 ? undefined : raw.slice(at + 1).replace(/\n$/, "") };
  });
}

test("AC-1618-4: WHEN the real release bump runs THEN it still passes", () => {
  const repo = join(import.meta.dirname, "..", "..");
  const real = Object.fromEntries(readdirSync(join(repo, "changelog.d")).filter((n) => n !== "README.md").map((n) => [n, readFileSync(join(repo, "changelog.d", n), "utf8")]));
  // Right after a release the repo has no fragments, so the real case always has one of its own (#1717).
  const own = { "9999999.fixed.md": "- This test's own fragment (#9999999)\n" };
  // The test changelog with three fragments, and this repo's own CHANGELOG.md with every fragment on this branch.
  for (const [fragments, changelog] of [[{ "31.added.md": "- Thirty-one (#31)\n", "4.fixed.md": "- Four,\n  second line (#4)\n", "12.added.md": "- Twelve (#12)" }, CHANGELOG], [{ ...real, ...own }, readFileSync(join(repo, "CHANGELOG.md"), "utf8")]]) {
    const root = tree(fragments);
    put(root, "CHANGELOG.md", changelog);
    const version = changelog === CHANGELOG ? "0.8.1" : JSON.parse(readFileSync(join(repo, "cli", "package.json"), "utf8")).version;
    for (const path of VERSION_FILES) put(root, path, `{\n  "version": "${version}"\n}\n`);
    git(root, "init", "-q", "-b", "main");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "main");
    assert.equal(quiet(() => bump("9.9.9", { root, bundle: false, today: "2026-12-07" })), 0);
    git(root, "add", "-A");
    const files = staged(root);
    assert.ok(files.some((f) => f.filename === "CHANGELOG.md") && files.some((f) => f.status === "removed"), "the bump changed CHANGELOG.md and deleted fragments");
    assert.deepEqual(changelogProblems(files, []), []);
  }
});

/** The new version's section of a bumped tree: from `## [0.8.2]` up to the next version heading. */
const section = (root) => read(root, "CHANGELOG.md").match(/^## \[0\.8\.2\][^\n]*\n([\s\S]*?)(?=^## \[)/m)[1];
const bumped = (fragments, changelog = CHANGELOG) => {
  const root = tree(fragments);
  put(root, "CHANGELOG.md", changelog);
  assert.equal(quiet(() => bump("0.8.2", { root, bundle: false, today: "2026-12-07" })), 0);
  return root;
};

test("AC-1619-3: WHEN the bump folds a security fragment and a leftover ### Security line THEN both land under ### Security, sorted by issue number", () => {
  const leftover = CHANGELOG.replace("### Fixed\n\n- A line written before fragments (#20)\n", "### Security\n\n- A leftover security line (#21)\n");
  const root = bumped({ "40.security.md": "- A security fix (#40)\n", "3.fixed.md": "- Three (#3)\n" }, leftover);
  assert.equal(section(root), "\n### Fixed\n\n- Three (#3)\n\n### Security\n\n- A leftover security line (#21)\n- A security fix (#40)\n\n");
  assert.deepEqual(readdirSync(join(root, "changelog.d")), ["README.md"]);
});

test("AC-1619-4: WHEN the bump folds a breaking fragment THEN the new section starts with ### Breaking, and hasBreaking returns true for that version", () => {
  const root = bumped({ "50.added.md": "- Fifty (#50)\n", "51.breaking.md": "- Settings moved to a new file (#51)\n" });
  assert.ok(section(root).startsWith("\n### Breaking\n\n- Settings moved to a new file (#51)\n\n### Added\n"), section(root));
  const text = read(root, "CHANGELOG.md");
  assert.equal(hasBreaking(text, "0.8.2"), true);
  assert.equal(hasBreaking(text, "0.8.1"), false, "the older release has no Breaking section");
  assert.equal(hasBreaking(read(bumped({ "50.added.md": "- Fifty (#50)\n" }), "CHANGELOG.md"), "0.8.2"), false, "no breaking fragment, no warning");
  // A leftover ### Breaking line folds too.
  const leftover = CHANGELOG.replace("### Fixed\n\n- A line written before fragments (#20)\n", "### Breaking\n\n- A leftover breaking line (#22)\n");
  assert.ok(section(bumped({}, leftover)).startsWith("\n### Breaking\n\n- A leftover breaking line (#22)\n"));
});

test("AC-1619-5: WHEN the bump folds a deprecated fragment THEN it lands under ### Deprecated, in the seven types' order", () => {
  const all = { "7.security.md": "- S (#7)\n", "6.deprecated.md": "- D (#6)\n", "5.removed.md": "- R (#5)\n", "4.fixed.md": "- F (#4)\n", "3.changed.md": "- C (#3)\n", "2.added.md": "- A (#2)\n", "1.breaking.md": "- B (#1)\n" };
  const headings = [...section(bumped(all)).matchAll(/^### (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(headings, ["Breaking", "Added", "Changed", "Fixed", "Removed", "Deprecated", "Security"]);
  const leftover = CHANGELOG.replace("### Fixed\n\n- A line written before fragments (#20)\n", "### Deprecated\n\n- A leftover deprecated line (#23)\n");
  assert.equal(section(bumped({ "60.deprecated.md": "- The old flag (#60)\n" }, leftover)), "\n### Deprecated\n\n- A leftover deprecated line (#23)\n- The old flag (#60)\n\n");
  for (const type of ["breaking", "deprecated", "security"]) assert.equal(checkFragment(`9.${type}.md`, "- Nine (#9)\n").why, undefined, type);
});

test("AC-1619-6: WHEN the bump folds only added, changed, fixed and removed fragments THEN the new section is the same as on main", () => {
  const root = bumped({ "9.removed.md": "- Nine (#9)\n", "8.changed.md": "- Eight (#8)\n", "12.added.md": "- Twelve (#12)\n", "2.added.md": "- Two (#2)\n", "4.fixed.md": "- Four (#4)\n" });
  // Pinned from main's changelog-fragments.mjs at 2f7cf1f2.
  assert.equal(section(root), "\n### Added\n\n- Two (#2)\n- Twelve (#12)\n\n### Changed\n\n- Eight (#8)\n\n### Fixed\n\n- Four (#4)\n- A line written before fragments (#20)\n\n### Removed\n\n- Nine (#9)\n\n");
});
