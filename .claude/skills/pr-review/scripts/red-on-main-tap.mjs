// Reads a Node test run's TAP report and says what each AC test did against the base (#750). Used by red-on-main.mjs.
export const RED = "red (assertion)";
export const GREEN = "green on base";
// A row the script can't prove red: the test never ran, or it failed with something other than an assertion.
export const cannotRun = (why) => `cannot-run (${why})`;

/**
 * The tests in a TAP report: { ok, name, skipped, todo, code, errorName, error, indent, children, parent }. `code`,
 * `name` and the first `error:` line come from the failure's YAML block, only from the block's own keys: an error message
 * that prints `code: ...` itself, such as a failed child process's output, sits deeper and is never read as one. The
 * runner prints a subtest before its parent, one level deeper, so a test claims the deeper tests just before it as its
 * `children`. A YAML block is skipped whole, so a `not ok` line that a message prints is never read as a test.
 */
export function parseTap(text) {
  const tests = [];
  const open = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].match(/^(\s*)(not ok|ok) \d+ - (.*?)(\s+# (SKIP|TODO).*)?$/);
    if (!head) continue;
    const test = { ok: head[2] === "ok", name: head[3], skipped: head[5] === "SKIP", todo: head[5] === "TODO", indent: head[1].length, children: [] };
    while (open.length && open.at(-1).indent > test.indent) {
      const child = open.pop();
      child.parent = test;
      test.children.unshift(child);
    }
    if (lines[i + 1]?.trim() === "---") i = readBlock(lines, i + 2, head[1], test);
    tests.push(test);
    open.push(test);
  }
  return tests;
}

/** Reads a test's YAML block from line `from` into `test`, and returns the index of the block's last line. */
function readBlock(lines, from, indent, test) {
  const key = new RegExp(`^${indent}  (code|name|error): (.*)$`);
  let j = from;
  for (; j < lines.length && lines[j].trimEnd() !== `${indent}  ...`; j++) {
    const field = lines[j].match(key);
    if (!field) continue;
    const value = field[2] === "|-" ? (lines[j + 1] ?? "").trim() : field[2].replace(/^(['"])(.*)\1$/, "$2");
    if (field[1] === "name") test.errorName ??= value;
    else test[field[1]] ??= value;
  }
  return j;
}

/** Whether the runner finished and printed its totals, so a test that is not in the report was never registered. */
export const finished = (text) => /^# tests \d+$/m.test(text);

/** The text with the temp checkout's own folder taken off every path, so a row names `cli/src/x.mjs`, not a temp folder. */
export function shorten(text, tree) {
  let out = text;
  for (const prefix of new Set([tree, tree.replaceAll("\\", "/")])) out = out.split(`${prefix}/`).join("").split(`${prefix}\\`).join("");
  return out;
}

/** The file or package the text says is missing, or null. An import that can't resolve and a read of a file that isn't there. */
export function missingThing(text, tree) {
  const found = text.match(/Cannot find (module|package) '([^']+)'/);
  if (found) return found[1] === "package" ? `package ${found[2]}` : shorten(found[2], tree);
  const read = text.match(/ENOENT: no such file or directory, \w+ '([^']+)'/);
  return read ? shorten(read[1], tree) : null;
}

const PRIORITY = [(v) => v.startsWith("cannot-run"), (v) => v === RED, (v) => v === GREEN];

// A skipped or todo test does not fail its parent, so what it did says nothing about the parent.
const live = (test) => !test.skipped && !test.todo;
const below = (test) => test.children.filter(live).flatMap((child) => [child, ...below(child)]);
const ancestors = (test) => (test.parent ? [test.parent, ...ancestors(test.parent)] : []);

/** Why one failed test is not an assertion failure: the file it is missing, or its own error. */
function why(test, tree, base) {
  const gone = missingThing(test.error ?? "", tree);
  if (gone) return cannotRun(`${gone} is missing on ${base}`);
  return cannotRun(shorten(`${test.errorName ? `${test.errorName}: ` : ""}${test.error ?? "failed"}`, tree).slice(0, 120));
}

/**
 * What one test did against the base. A parent that fails because a subtest failed only says "N subtests failed", so
 * its subtests decide: an assertion in any of them is red, else the first failing one gives the reason.
 */
function one(test, tree, base) {
  if (test.skipped) return cannotRun("the test is skipped");
  if (test.todo) return cannotRun("todo");
  if (test.ok) return GREEN;
  const failed = below(test).filter((child) => !child.ok);
  if (test.code === "ERR_ASSERTION" || failed.some((child) => child.code === "ERR_ASSERTION")) return RED;
  return why(failed.find((child) => !below(child).some((kid) => !kid.ok)) ?? test, tree, base);
}

/**
 * What the AC test `id` did, from the run's tests and its whole output, or null when the run finished and never
 * registered that title (the ID sat in a string). A test inside a test that carries the ID is part of that one. Titles
 * that share an ID show the worst: cannot-run, then red. `base` names the side in a row's reason.
 */
export function verdict(id, tests, output, { tree, base }) {
  const named = (t) => t.name.startsWith(id) && !/\d/.test(t.name[id.length] ?? "");
  const mine = tests.filter((t) => named(t) && !ancestors(t).some(named));
  if (mine.length) {
    const all = mine.map((t) => one(t, tree, base));
    return PRIORITY.map((is) => all.find(is)).find(Boolean);
  }
  if (tests.length && finished(output)) return null;
  const gone = missingThing(output, tree);
  const first = shorten(output, tree).split("\n").map((l) => l.replace(/^#\s*/, "").trim()).find((l) => /error/i.test(l));
  return cannotRun(gone ? `${gone} is missing on ${base}` : `no result${first ? `: ${first.slice(0, 100)}` : ""}`);
}
