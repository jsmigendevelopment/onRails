// #430: every copy sync-skills.mjs makes (its COPIES list) is marked `linguist-generated` in the kit's .gitattributes,
// so pr-size.mjs counts a shared script once, in its master, however many copies it has. And `--check`, which keeps
// each copy equal to its master, still fails on a copy out of sync however the script is started. And every marked
// script path is a COPIES target or a listed exception (#1875).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { COPIES } from "../../scripts/sync-copies.mjs";
import { put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { SCRIPTS, checkout, git } from "./pr-rules-fakes.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
/** Every committed .gitattributes in the kit, by its path: pr-size.mjs reads them all, nested ones too (#1883). */
const KIT = Object.fromEntries(git(REPO, "ls-files", "-z").split("\0").filter((path) => /(?:^|\/)\.gitattributes$/.test(path)).map((path) => [path, readFileSync(join(REPO, path), "utf8")]));
const KIT_ATTRIBUTES = KIT[".gitattributes"];
/** .gitattributes files by their path; a string is the root one's text. */
const asFiles = (attributes) => (typeof attributes === "string" ? { ".gitattributes": attributes } : attributes);
const posix = (path) => path.split(sep).join("/");
const PAIRS = COPIES.map(([master, copy]) => [posix(master), posix(copy)]);
const MASTERS = [...new Set(PAIRS.map(([master]) => master))];
const TARGETS = PAIRS.map(([, copy]) => copy);
const lines = (n) => Array.from({ length: n }, (_, i) => `// line ${i}`).join("\n") + "\n";

/** The paths `attributes`, committed as main's .gitattributes files, mark `linguist-generated`, as pr-size.mjs reads them. */
async function marked(attributes, paths) {
  const { ".gitattributes": root = "", ...nested } = asFiles(attributes);
  const dir = checkout(root);
  for (const [path, text] of Object.entries(nested)) put(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "nested .gitattributes");
  const { generated } = await import(pathToFileURL(join(dir, SCRIPTS, "pr-size.mjs")).href);
  return generated(paths, "HEAD");
}

/** pr-size.mjs --base main, on a branch that adds `extra` lines to each of `paths`, on top of the kit's .gitattributes. */
function sizeOf(paths, extra) {
  const dir = checkout(KIT_ATTRIBUTES);
  git(dir, "branch", "-M", "main");
  git(dir, "switch", "-q", "-c", "fix/9-shared");
  for (const path of paths) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    // Appended, so the coordinate scripts the checkout runs (command-for.mjs is a copy too) keep working.
    writeFileSync(file, (existsSync(file) ? readFileSync(file, "utf8") : "") + lines(extra));
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "branch");
  return spawnSync(process.execPath, [join(dir, SCRIPTS, "pr-size.mjs"), "--base", "main"], { cwd: dir, encoding: "utf8", env: safeEnv() });
}

test("AC-430-1: WHEN a PR changes a shared script THEN pr-size.mjs counts its lines once, in the master file", unixOnly, () => {
  // #428's case: one 231-line script with two copies counted 693 lines.
  const week = ["scripts/insights-week.mjs", ".agents/skills/coordinate/scripts/insights-week.mjs", "cli/src/insights-week.mjs"];
  const one = sizeOf(week, 231);
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /HEAD against main: 231 changed lines counted, 462 not counted/);
  assert.match(one.stdout, /Biggest files:\n {2}231\tscripts\/insights-week\.mjs\n?$/);
  // Every master and every copy at once: only the masters count.
  const all = sizeOf([...MASTERS, ...TARGETS], 3);
  assert.match(all.stdout, new RegExp(`: ${MASTERS.length * 3} changed lines counted, ${TARGETS.length * 3} not counted`), all.stdout + all.stderr);
});

// The folders sync-skills.mjs --check reads, relative to the repo.
const SYNCED = ["scripts", "guide", ".agents/skills", ".agents/tools", ".claude/skills", ".github/ISSUE_TEMPLATE", "plugin/skills", "cli/src", "stacks/tanstack-start/scripts/suspicious", "templates/research-library"];
const symlinks = { skip: process.platform === "win32" ? "making a symlink needs extra rights on Windows" : false };

test("#430 round 1, must 1: sync-skills.mjs --check fails on a copy out of sync, started through a symlinked file or folder", symlinks, () => {
  const scratch = tmp("onrails-sync-link-");
  const repo = join(scratch, "repo");
  for (const folder of SYNCED) cpSync(join(REPO, folder), join(repo, folder), { recursive: true });
  const check = (script, cwd) => spawnSync(process.execPath, [script, "--check"], { cwd, encoding: "utf8", env: safeEnv() });
  assert.equal(check(join(repo, "scripts", "sync-skills.mjs"), repo).status, 0, "the copied repo starts in sync");
  appendFileSync(join(repo, "cli", "src", "insights-week.mjs"), "// out of sync\n");
  symlinkSync(join(repo, "scripts", "sync-skills.mjs"), join(scratch, "sync.mjs"));
  symlinkSync(repo, join(scratch, "link"), "dir");
  const runs = {
    "the script itself": [join(repo, "scripts", "sync-skills.mjs"), repo],
    "a symlinked file": [join(scratch, "sync.mjs"), repo],
    "a symlinked repo folder": [join(scratch, "link", "scripts", "sync-skills.mjs"), join(scratch, "link")],
  };
  for (const [name, [script, cwd]] of Object.entries(runs)) {
    const r = check(script, cwd);
    assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /differs: cli\/src\/insights-week\.mjs \(master: scripts\/insights-week\.mjs\)/, name);
  }
});

test("AC-430-2: WHEN a COPIES target has no linguist-generated line THEN a kit test fails and names it", async () => {
  const unmarked = async (paths) => {
    const set = await marked(KIT_ATTRIBUTES, paths);
    return paths.filter((path) => !set.has(path));
  };
  const missing = await unmarked(TARGETS);
  assert.deepEqual(missing, [], `.gitattributes doesn't mark these sync-skills copies linguist-generated: ${missing.join(", ")}`);
  // A copy added to COPIES without a line is named.
  assert.deepEqual(await unmarked([...TARGETS, "cli/src/new-copy.mjs"]), ["cli/src/new-copy.mjs"]);
  // The masters still count.
  const masters = await marked(KIT_ATTRIBUTES, MASTERS);
  assert.deepEqual([...masters], [], "a master is marked linguist-generated, so its lines wouldn't count");
});

// #1875, the other direction: a marked script path that no COPIES entry writes would leave a hand-written file there
// out of pr-size.mjs. A mark may go in ahead of the pull request that adds its copy (#1873) only with an entry here:
// the path (or a mark line, as the test names it, #1883), then the issue that adds the copy and why. Empty: every
// marked script path on main is a COPIES target.
const NOT_COPIES = new Map();
const SCRIPT_DIRS = /^(?:cli\/src|\.agents\/skills\/[^/]+\/scripts)\//;

/** Two macros, the second set only through the first: `gen2` marks a path `linguist-generated`, as git expands it. */
const CHAINED = "[attr]gen linguist-generated\n[attr]gen2 gen\n";
const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };

/** A line's pattern and attributes. A pattern that starts with `"` is C-quoted, as git reads it; null if that fails. */
function parse(line) {
  if (!line.startsWith('"')) {
    const [pattern, ...attrs] = line.split(/\s+/);
    return { pattern, attrs };
  }
  const raw = Buffer.from(line);
  const bytes = [];
  for (let i = 1; i < raw.length; i++) {
    if (raw[i] === 0x22) return { pattern: Buffer.from(bytes).toString(), attrs: raw.subarray(i + 1).toString().trim().split(/\s+/) };
    const octal = raw.subarray(i + 1, i + 4).toString();
    const escape = String.fromCharCode(raw[i + 1]);
    if (raw[i] !== 0x5c) {
      bytes.push(raw[i]);
    } else if (/^[0-3][0-7]{2}$/.test(octal)) {
      bytes.push(parseInt(octal, 8));
      i += 3;
    } else if (Object.hasOwn(ESCAPES, escape)) {
      bytes.push(ESCAPES[escape]);
      i += 1;
    } else return null;
  }
  return null;
}

/** Whether a path that starts with `prefix` can lie in a script folder. */
function reaches(prefix) {
  if (SCRIPT_DIRS.test(prefix) || "cli/src/".startsWith(prefix)) return true;
  const skill = /^\.agents\/skills\/[^/]*(\/.*)?$/.exec(prefix);
  return skill ? skill[1] === undefined || "/scripts/".startsWith(skill[1]) : ".agents/skills/".startsWith(prefix);
}

/** What one line of the .gitattributes at `file` marks, as git reads it: `paths`, each a path it names relative to the
 * repo, whatever its attributes, so git decides; and `lines`, the line itself when it is no one path, sets the mark and
 * could mark a script that isn't there yet (fail-closed). */
function named(file, line, sets) {
  const text = line.trim();
  if (!text || text.startsWith("#") || text.startsWith("[attr]")) return { paths: [], lines: [] };
  const parsed = parse(text);
  if (!parsed) return { paths: [], lines: [`${file}: ${text}`] };
  // A pattern with no slash, or only a trailing one, matches at any depth below its file's folder; any other is anchored there.
  const base = file.slice(0, file.lastIndexOf("/") + 1);
  const anchored = parsed.pattern.replace(/^\//, "");
  const floating = !parsed.pattern.replace(/\/$/, "").includes("/");
  const glob = anchored.search(/[*?[\\]/);
  const prefix = floating ? base : base + (glob < 0 ? anchored : anchored.slice(0, glob));
  const lines = (floating || glob >= 0) && sets(parsed.attrs) && reaches(prefix) ? [`${file}: ${text}`] : [];
  return { paths: glob < 0 ? [base + anchored] : [], lines };
}

/** Each line of `files` read as a pattern and its attributes; a macro's pattern is `[attr]<name>`, quoted or not. */
const parsedLines = (files) => files.flatMap(([, lines]) => lines.map((line) => parse(line.trim())).filter(Boolean));

/** The attributes in `files` that mark a path by themselves, as pr-size.mjs decides: each goes on its own line through
 * its generated(), so every value it counts (`set`, `true`) counts here, with no list of its own to fall behind. */
async function marking(files) {
  const attrs = [...new Set(parsedLines(files).flatMap(({ attrs }) => attrs))];
  const set = await marked(attrs.map((attr, i) => `probe/${i} ${attr}\n`).join(""), attrs.map((_, i) => `probe/${i}`));
  return new Set(attrs.filter((_, i) => set.has(`probe/${i}`)));
}

/** The macros in `files` that set the mark, directly or through other macros: git expands them all the way through. */
function macrosSetting(files, direct) {
  const defs = parsedLines(files).filter(({ pattern }) => pattern.startsWith("[attr]"));
  const macros = new Set();
  for (let size = -1; size !== macros.size; ) {
    size = macros.size;
    for (const { pattern, attrs } of defs) if (attrs.some((attr) => direct.has(attr) || macros.has(attr))) macros.add(pattern.slice(6));
  }
  return macros;
}

/** The script paths `attributes` marks `linguist-generated` that no COPIES entry writes and `allowed` doesn't list,
 * then each mark line `named` can't read as one path. It reads every .gitattributes file, nested ones too, as pr-size.mjs
 * does, and asks git about each path a line names, so a mark with no file yet counts, and each tracked file. */
async function orphans(attributes, allowed = NOT_COPIES) {
  const files = Object.entries(asFiles(attributes)).map(([file, text]) => [file, text.split(/\r?\n/)]);
  const direct = await marking(files);
  const macros = macrosSetting(files, direct);
  const sets = (attrs) => attrs.some((attr) => direct.has(attr) || macros.has(attr));
  const read = files.flatMap(([file, lines]) => lines.map((line) => named(file, line, sets)));
  const tracked = git(REPO, "ls-files", "-z", "cli/src", ".agents/skills").split("\0");
  const paths = [...new Set([...read.flatMap((r) => r.paths), ...tracked])].filter((path) => SCRIPT_DIRS.test(path));
  const set = await marked(attributes, paths);
  const unread = read.flatMap((r) => r.lines);
  return [...paths.filter((path) => set.has(path) && !TARGETS.includes(path)), ...unread].filter((name) => !allowed.has(name));
}

test("AC-1875-2: WHEN copies-generated.test.mjs runs on main THEN every marked script path is a COPIES target or a listed exception", async () => {
  const found = await orphans(KIT_ATTRIBUTES);
  assert.deepEqual(found, [], `.gitattributes marks these script paths linguist-generated, but no COPIES entry writes them: ${found.join(", ")}`);
  for (const [path, why] of NOT_COPIES) assert.match(why, /#\d+/, `${path}: an exception names the issue that adds its copy`);
});

test("AC-1875-1: WHEN .gitattributes marks a script path that is no COPIES target and no exception THEN the kit test names it", async () => {
  const extra = ["cli/src/not-a-copy.mjs", ".agents/skills/ask/scripts/not-a-copy.mjs"];
  const withExtra = KIT_ATTRIBUTES + extra.map((path) => `${path} linguist-generated\n`).join("");
  assert.deepEqual(await orphans(withExtra), extra);
  // A pattern over the whole folder names each hand-written script it covers.
  const found = await orphans(`${KIT_ATTRIBUTES}cli/** linguist-generated\n`);
  assert.ok(found.includes("cli/src/doctor.mjs"), found.join(", "));
  assert.ok(!found.some((path) => TARGETS.includes(path)), "a COPIES target is named");
  // An exception lets a pending copy's mark through, and only that one.
  assert.deepEqual(await orphans(withExtra, new Map([[extra[0], "#1: its copy lands in an open pull request"]])), [extra[1]]);
  // A mark set through a macro that names another macro is named too: git expands macros all the way through (#1883).
  assert.deepEqual(await orphans(`${KIT_ATTRIBUTES}${CHAINED}cli/src/not-a-copy.mjs gen2\n`), ["cli/src/not-a-copy.mjs"]);
});

test("AC-1883-1: WHEN a nested .gitattributes marks a script path that is no COPIES target and no exception THEN the kit test names it", async () => {
  const found = await orphans({
    ...KIT,
    "cli/src/.gitattributes": "doctor.mjs linguist-generated\n",
    ".agents/skills/ask/scripts/.gitattributes": "/not-a-copy.mjs linguist-generated\n",
  });
  assert.ok(found.includes("cli/src/doctor.mjs"), `a tracked hand-written script: ${found.join(", ")}`);
  assert.ok(found.includes(".agents/skills/ask/scripts/not-a-copy.mjs"), `a pending mark: ${found.join(", ")}`);
});

test("AC-1883-2: WHEN .gitattributes marks a pending script path with a leading slash, in quotes or as a pattern THEN the kit test names it", async () => {
  const forms = {
    "/cli/src/not-a-copy.mjs": "cli/src/not-a-copy.mjs",
    '"cli/src/not a copy.mjs"': "cli/src/not a copy.mjs",
    '"cli/src/\\303\\251.mjs"': "cli/src/é.mjs",
    "cli/src/[n]ot-a-copy.mjs": ".gitattributes: cli/src/[n]ot-a-copy.mjs linguist-generated",
    ".agents/skills/*/scripts/not-a-copy.mjs": ".gitattributes: .agents/skills/*/scripts/not-a-copy.mjs linguist-generated",
    '"cli/src/unclosed.mjs': '.gitattributes: "cli/src/unclosed.mjs linguist-generated',
  };
  for (const [pattern, name] of Object.entries(forms)) {
    assert.deepEqual(await orphans(`${KIT_ATTRIBUTES}${pattern} linguist-generated\n`), [name], pattern);
  }
  // A pattern that can't reach the script folders names nothing.
  assert.deepEqual(await orphans(`${KIT_ATTRIBUTES}plugin/*/scripts/[x].mjs linguist-generated\n`), []);
  // A pattern set through a chained macro is named as a line.
  const chained = `${KIT_ATTRIBUTES}${CHAINED}cli/src/[n]ot-a-copy.mjs gen2\n`;
  assert.deepEqual(await orphans(chained), [".gitattributes: cli/src/[n]ot-a-copy.mjs gen2"]);
  // Every value pr-size.mjs counts sets the mark on a pattern line: git prints `set` for `=set` too, and `true` for `=true`.
  for (const line of ["cli/src/*.new.mjs linguist-generated=set", "cli/src/?x.mjs linguist-generated=set", ".agents/skills/ask/scripts/*.new.mjs linguist-generated=set", "cli/src/[x].mjs linguist-generated=set", "cli/src/*.new.mjs linguist-generated=true"]) {
    assert.deepEqual(await orphans(`${KIT_ATTRIBUTES}${line}\n`), [`.gitattributes: ${line}`], line);
  }
  assert.deepEqual(await orphans(`${KIT_ATTRIBUTES}[attr]gen linguist-generated=set\ncli/src/*.new.mjs gen\n`), [".gitattributes: cli/src/*.new.mjs gen"]);
  const nested = await orphans({ ...KIT, "cli/src/.gitattributes": "*.new.mjs linguist-generated=set\n" });
  assert.deepEqual(nested, ["cli/src/.gitattributes: *.new.mjs linguist-generated=set"]);
  // git reads a quoted macro name as a macro too.
  const quoted = await orphans(`${KIT_ATTRIBUTES}"[attr]gen" linguist-generated=set\ncli/src/*.new.mjs gen\n`);
  assert.ok(quoted.includes(".gitattributes: cli/src/*.new.mjs gen"), quoted.join(", "));
  // A value pr-size.mjs doesn't count marks nothing, and a macro given a value doesn't expand.
  for (const attrs of ["linguist-generated=1", "linguist-generated=yes", "linguist-generated=SET", "-linguist-generated", "!linguist-generated"]) {
    assert.deepEqual(await orphans(`${KIT_ATTRIBUTES}cli/src/*.new.mjs ${attrs}\n`), [], attrs);
  }
  assert.deepEqual(await orphans(`${KIT_ATTRIBUTES}[attr]gen linguist-generated\ncli/src/*.new.mjs gen=x\n`), []);
});

test("AC-1883-3: WHEN copies-generated.test.mjs runs on main THEN it reads every committed .gitattributes and finds no orphan mark", async () => {
  assert.ok("stacks/tanstack-start/.gitattributes" in KIT, Object.keys(KIT).join(", "));
  assert.deepEqual(await orphans(KIT), []);
});
