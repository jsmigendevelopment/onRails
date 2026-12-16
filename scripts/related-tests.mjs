// #1920: prints the test files a change needs, one per line, so builders and reviewers run the same set. A test file
// under cli/test/ or evals/test/ is related when:
//   1. the diff adds or changes it;
//   2. it names a changed file's file name, whole (a repo path ends in its file name, so that covers the path too);
//   3. it names a folder that holds a changed file, as one quoted string (".agents/skills", "../../.agents/skills/"),
//      as quoted parts in a row (".agents", "skills"), or from its own folder ("fixtures" in cli/test); or it reads
//      its own folder or its parent from import.meta.url (new URL(".") or (".."), dirname(fileURLToPath(...)),
//      import.meta.dirname, __dirname); or it names the repo root ("../../"), lists a folder (readdirSync,
//      git ls-files), and the changed file sits directly in it.
// Rule 3 also reads the helpers a test imports from the test folders, so full-branch-scan, which reads .agents/skills
// through full-branch-scan.mjs, counts: a search by file name missed it (#1916). Rule 2 reads the test alone, as
// helpers.mjs names files for every test that imports it.
// It prints a test too many rather than miss one. --run then runs them the way each folder's suite does.
import { realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIRS = ["cli/test", "evals/test"];
const USAGE = "usage: node scripts/related-tests.mjs --base <ref> [--head <ref>] [--run]";
// As cli/package.json's `test` and the root package.json's `test:evals` run them.
const RUNNERS = [
  { dir: "cli/test/", cwd: "cli", args: ["--require", "./test/safe-path-preload.mjs", "--test"] },
  { dir: "evals/test/", cwd: ".", args: ["--test"] },
];
const Q = "[\"'`]";
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const IMPORT = /\b(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"'\n]+)["']/g;
// The repo root from a test folder, and a call that lists a folder. Most tests name the root only to read named files.
const ROOT_LITERAL = new RegExp(`${Q}\\.\\./\\.\\./?${Q}`);
const LISTS = /\breaddirSync\(|\bls-files\b/;
// A file's own folder and its parent, reached from import.meta.url. A constant that holds one (HERE, TESTS) is set in
// the same text, so the expression alone counts: temp-cleanup and test-files read their folder that way.
const OWN = new RegExp(`new URL\\(\\s*${Q}\\./?${Q}\\s*,\\s*import\\.meta\\.url|dirname\\(\\s*fileURLToPath\\(\\s*import\\.meta\\.url\\s*\\)\\s*\\)|\\b__dirname\\b|\\bimport\\.meta\\.dirname\\b`);
const PARENT = new RegExp(`new URL\\(\\s*${Q}\\.\\./?${Q}\\s*,\\s*import\\.meta\\.url`);

/** The folders that hold `path`, nearest last: "a/b/c.md" gives ["a", "a/b"]. */
const folders = (path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));

/** The patterns that name `folder` from a file in `from`: rule 3. */
function folderPatterns(folder, from) {
  const whole = [folder, ...(folder.startsWith(`${from}/`) ? [folder.slice(from.length + 1)] : [])];
  const parts = folder.split("/");
  const patterns = whole.map((f) => `${Q}(?:\\.{1,2}/)*${escape(f)}/?${Q}`);
  if (parts.length > 1) patterns.push(parts.map((p) => `${Q}${escape(p)}${Q}`).join("\\s*,\\s*"));
  return patterns;
}

/** True when `text`, in a file in `from`, reads its own folder or its parent and that folder holds `changed`: rule 3. */
const readsHome = (from, text, changed) =>
  (changed.startsWith(`${from}/`) && OWN.test(text)) || (changed.startsWith(`${posix.dirname(from)}/`) && PARENT.test(text));

/** A check for one changed file: (file, text) is true when that text names it (rule 2) or a folder holding it (rule 3). */
function matcher(changed) {
  const name = new RegExp(`(?<![\\w.-])${escape(posix.basename(changed))}(?![\\w-])`);
  const cache = new Map();
  return (file, text, own) => {
    if (own && name.test(text)) return true;
    if (!changed.includes("/")) return ROOT_LITERAL.test(text) && LISTS.test(text);
    const from = posix.dirname(file);
    if (readsHome(from, text, changed)) return true;
    if (!cache.has(from)) cache.set(from, new RegExp(folders(changed).flatMap((f) => folderPatterns(f, from)).join("|")));
    return cache.get(from).test(text);
  };
}

/** A test file and the helpers it imports from the test folders, each as [path, text]. */
function withHelpers(test, known, read) {
  const seen = new Map();
  const visit = (file) => {
    if (seen.has(file) || !known.has(file)) return;
    seen.set(file, read(file));
    for (const [, spec] of seen.get(file).matchAll(IMPORT)) visit(posix.normalize(posix.join(posix.dirname(file), spec)));
  };
  visit(test);
  return [...seen];
}

/** The related test files, sorted. `files`: every path under the test folders at the head; `read(path)`: its text. */
export function related({ changed, files, read }) {
  const known = new Set(files.filter((f) => /\.m?js$/.test(f)));
  const checks = changed.map(matcher);
  const tests = files.filter((f) => TEST_DIRS.some((dir) => f.startsWith(`${dir}/`)) && f.endsWith(".test.mjs"));
  const hit = (test) => changed.includes(test) || withHelpers(test, known, read).some(([file, text]) => checks.some((check) => check(file, text, file === test)));
  return tests.filter(hit).sort();
}

class UsageError extends Error {}

function git(top, args, input) {
  const out = spawnSync("git", args, { cwd: top, input, maxBuffer: 1 << 30 });
  if (out.status !== 0) throw new UsageError(`git ${args[0]} failed: ${String(out.stderr ?? out.error).trim()}`);
  return out.stdout;
}

/** The text of each path at `ref`, read in one `git cat-file --batch`. */
function readAt(top, ref, paths) {
  const out = git(top, ["cat-file", "--batch"], paths.map((p) => `${ref}:${p}\n`).join(""));
  const texts = new Map();
  let at = 0;
  for (const path of paths) {
    const end = out.indexOf(10, at);
    const size = Number(out.toString("utf8", at, end).split(" ")[2]);
    texts.set(path, out.toString("utf8", end + 1, end + 1 + size));
    at = end + 2 + size;
  }
  return texts;
}

function parse(args) {
  const opts = { head: "HEAD", run: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--run") opts.run = true;
    else if (["--base", "--head"].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith("-")) opts[args[i].slice(2)] = args[++i];
    else return null;
  }
  return opts.base ? opts : null;
}

/**
 * The options in `value` as node splits NODE_OPTIONS: on spaces outside double quotes, the quotes dropped, and a
 * backslash inside quotes taking the next character as it is. Each option is { text, word }: its text in `value`, and
 * the word node reads.
 */
function nodeOptions(value) {
  const options = [];
  let option = null;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === " " && !quoted) {
      option = null;
      continue;
    }
    if (!option) options.push((option = { start: i, word: "" }));
    if (value[i] === '"') quoted = !quoted;
    else option.word += value[quoted && value[i] === "\\" ? ++i : i];
    option.end = i + 1;
  }
  return options.map(({ start, end, word }) => ({ text: value.slice(start, end), word }));
}

const REPORTER = /^--test[-_]reporter(?:[-_]destination)?(=|$)/;

/**
 * `value` without its test reporters and their destinations, in every spelling node reads (`_` for `-`, quotes, a
 * separate value). Node adds a reporter named there to the one on the command line, then exits when they outnumber the
 * destinations (#2029). The options kept are joined with one space, each as written, so a quoted path keeps its spaces.
 */
function withoutReporters(value = "") {
  const kept = [];
  const options = nodeOptions(value);
  for (let i = 0; i < options.length; i++) {
    const flag = REPORTER.exec(options[i].word);
    if (!flag) kept.push(options[i].text);
    else if (!flag[1]) i++;
  }
  return kept.join(" ");
}

// Run alongside TAP. Only file summaries exclude Node's synthetic pass for an empty test file.
export default async function* checkExecution(events) {
  let ran = 0;
  for await (const { type, data } of events) {
    if (type === "test:summary" && data.file) ran += data.counts.passed + data.counts.failed;
  }
  if (!ran) {
    process.exitCode = 1;
    yield `${posix.dirname(process.argv.at(-1))}/ ran no tests\n`;
  }
}

function runTests(top, tests) {
  // With no files, `node --test` would run every test it finds.
  if (tests.length === 0) {
    console.log("No related tests.");
    return 0;
  }
  // The test runs below inherit it.
  process.env.NODE_OPTIONS = withoutReporters(process.env.NODE_OPTIONS);
  let status = 0;
  for (const { dir, cwd, args } of RUNNERS) {
    const mine = tests.filter((t) => t.startsWith(dir)).map((t) => posix.relative(cwd, t));
    // TAP on every Node: node's default reporter is TAP off a terminal on Node 22, but spec on Node 24 (#2029).
    const reporters = [
      "--test-reporter=tap", "--test-reporter-destination=stdout",
      `--test-reporter=${fileURLToPath(import.meta.url)}`, "--test-reporter-destination=stderr",
    ];
    if (mine.length && spawnSync(process.execPath, [...args, ...reporters, ...mine], { cwd: join(top, cwd), stdio: "inherit" }).status !== 0) status = 1;
  }
  return status;
}

function main(args) {
  const opts = parse(args);
  if (!opts) throw new UsageError("bad arguments");
  const top = String(git(process.cwd(), ["rev-parse", "--show-toplevel"])).trim();
  const changed = String(git(top, ["diff", "--name-only", "--no-renames", "-z", `${opts.base}...${opts.head}`, "--"])).split("\0").filter(Boolean);
  const files = String(git(top, ["ls-tree", "-r", "-z", "--name-only", opts.head, "--", ...TEST_DIRS])).split("\0").filter(Boolean);
  const texts = readAt(top, opts.head, files.filter((f) => /\.m?js$/.test(f)));
  const tests = related({ changed, files, read: (path) => texts.get(path) });
  for (const test of tests) console.log(test);
  return opts.run ? runTests(top, tests) : 0;
}

/** True when node started this file, also through a symlink (as in check-research.mjs, #506). */
function isMainModule() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n${USAGE}`);
    process.exitCode = 2;
  }
}
