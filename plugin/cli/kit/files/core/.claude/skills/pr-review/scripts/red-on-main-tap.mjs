// Reads a Node test run's TAP report and says what each AC test did against the base (#750). Used by red-on-main.mjs.
export const RED = "red (assertion)";
export const GREEN = "green on base";
// A row the script can't prove red: the test never ran, or it failed with something other than an assertion.
export const cannotRun = (why) => `cannot-run (${why})`;

/**
 * The tests in a TAP report: { ok, name, skipped, code, errorName, error }. `code`, `name` and the first `error:` line
 * come from the failure's YAML block, only from the block's own keys: an error message that prints `code: ...` itself,
 * such as a failed child process's output, sits deeper and is never read as one.
 */
export function parseTap(text) {
  const tests = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].match(/^(\s*)(not ok|ok) \d+ - (.*?)(\s+# (SKIP|TODO).*)?$/);
    if (!head) continue;
    const test = { ok: head[2] === "ok", name: head[3], skipped: Boolean(head[4]) };
    const key = new RegExp(`^${head[1]}  (code|name|error): (.*)$`);
    for (let j = i + 1; j < lines.length && lines[j].trim() !== "..."; j++) {
      const field = lines[j].match(key);
      if (!field) continue;
      const value = field[2] === "|-" ? (lines[j + 1] ?? "").trim() : field[2].replace(/^(['"])(.*)\1$/, "$2");
      if (field[1] === "name") test.errorName ??= value;
      else test[field[1]] ??= value;
    }
    tests.push(test);
  }
  return tests;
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
  if (found) return found[1] === "package" ? `package ${found[2]} is not installed` : shorten(found[2], tree);
  const read = text.match(/ENOENT: no such file or directory, \w+ '([^']+)'/);
  return read ? shorten(read[1], tree) : null;
}

const PRIORITY = [(v) => v.startsWith("cannot-run"), (v) => v === RED, (v) => v === GREEN];

/** What one test did against the base. */
function one(test, tree, base) {
  if (test.skipped) return cannotRun("the test is skipped");
  if (test.ok) return GREEN;
  if (test.code === "ERR_ASSERTION") return RED;
  const gone = missingThing(test.error ?? "", tree);
  if (gone) return cannotRun(`${gone} is missing on ${base}`);
  return cannotRun(shorten(`${test.errorName ? `${test.errorName}: ` : ""}${test.error ?? "failed"}`, tree).slice(0, 120));
}

/**
 * What the AC test `id` did, from the run's tests and its whole output, or null when the run finished and never
 * registered that title (the ID sat in a string). Titles that share an ID show the worst: cannot-run, then red.
 * `base` names the side in a row's reason.
 */
export function verdict(id, tests, output, { tree, base }) {
  const mine = tests.filter((t) => t.name.startsWith(id) && !/\d/.test(t.name[id.length] ?? ""));
  if (mine.length) {
    const all = mine.map((t) => one(t, tree, base));
    return PRIORITY.map((is) => all.find(is)).find(Boolean);
  }
  if (tests.length && finished(output)) return null;
  const gone = missingThing(output, tree);
  const first = shorten(output, tree).split("\n").map((l) => l.replace(/^#\s*/, "").trim()).find((l) => /error/i.test(l));
  return cannotRun(gone ? `${gone} is missing on ${base}` : `no result${first ? `: ${first.slice(0, 100)}` : ""}`);
}
