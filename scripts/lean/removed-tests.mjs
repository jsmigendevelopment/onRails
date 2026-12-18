#!/usr/bin/env node
// #2564 (M1, rule 7): names the tests a change removes, by test title, from two local snapshots of a checkout.
//   node scripts/lean/removed-tests.mjs [--json] <base-dir> <head-dir>
// A test is a `test(...)` or `it(...)` call with a literal title, or a Go `func TestX(`, in a file the agent-files
// guard already treats as a test (its TEST_FILE, #164). Titles are compared across the whole snapshot, not per file,
// so a test that moved to another file still counts as present: a count of deleted lines would flag it as removed.
// A title used n times at base and m < n times at head counts n - m removals.
// A snapshot folder that isn't there marks the comparison unmeasured (exit 0), never a zero.
// It reads only the two folders: no network, no Git, no other files. Exit 2: bad arguments.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { TEST_FILE } from "../../.agents/skills/coordinate/scripts/agent-files.mjs";

const USAGE = "usage: removed-tests.mjs [--json] <base-dir> <head-dir>";
const SKIP_DIRS = new Set([".git", "node_modules"]);
// A JS test call with a quoted title: test("a"), it('b'), test.only(`c`), it.skip("d").
const JS_TITLE = /\b(?:test|it)(?:\.(?:only|skip|todo|concurrent))?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
const GO_TITLE = /^func (Test\w*)\(/gm;

/** Test titles declared in one file's text, in order. */
export function titlesIn(text, path) {
  const pattern = path.endsWith("_test.go") ? GO_TITLE : JS_TITLE;
  return [...text.matchAll(pattern)].map((m) => m[2] ?? m[1]);
}

function* files(root, dir = root) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(root, full);
    else if (entry.isFile()) yield relative(root, full).split(sep).join("/");
  }
}

/** Every test in a snapshot folder: [{ title, file }], sorted by file. */
export function testsIn(root) {
  const found = [];
  for (const file of [...files(root)].sort()) {
    if (!TEST_FILE.test(file)) continue;
    for (const title of titlesIn(readFileSync(join(root, file), "utf8"), file)) found.push({ title, file });
  }
  return found;
}

const countBy = (tests) => tests.reduce((m, t) => m.set(t.title, (m.get(t.title) ?? 0) + 1), new Map());

/**
 * The comparison of two test lists. removed: base tests whose title is gone at head (or used fewer times).
 * moved: base tests whose title is still at head but no longer in the same file.
 */
export function compareTests(base, head) {
  const left = countBy(head);
  const removed = [];
  for (const t of base) {
    const n = left.get(t.title) ?? 0;
    if (n === 0) removed.push(t);
    else left.set(t.title, n - 1);
  }
  const headPlaces = new Set(head.map((t) => `${t.file}\0${t.title}`));
  const gone = new Set(removed);
  const moved = base.filter((t) => !gone.has(t) && !headPlaces.has(`${t.file}\0${t.title}`));
  return { measured: true, base: base.length, head: head.length, removed, moved: moved.length };
}

const isDir = (path) => existsSync(path) && statSync(path).isDirectory();

/** The comparison of two snapshot folders, or { measured: false, missing } when one isn't there. */
export function compareSnapshots(baseDir, headDir) {
  const missing = [["base", baseDir], ["head", headDir]].filter(([, dir]) => !isDir(dir)).map(([side]) => side);
  if (missing.length) return { measured: false, missing };
  return compareTests(testsIn(baseDir), testsIn(headDir));
}

/** Plain-text report: the removed titles with their base file, then counts. */
export function format(result) {
  if (!result.measured) return `unmeasured: no ${result.missing.join(" or ")} snapshot\n`;
  const lines = [`tests at base ${result.base}, at head ${result.head}, removed ${result.removed.length}, moved ${result.moved}`];
  for (const t of result.removed) lines.push(`  removed: ${t.title} (${t.file})`);
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const dirs = json ? argv.slice(1) : argv;
  if (dirs.length !== 2 || dirs.some((d) => d.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const result = compareSnapshots(dirs[0], dirs[1]);
  process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
