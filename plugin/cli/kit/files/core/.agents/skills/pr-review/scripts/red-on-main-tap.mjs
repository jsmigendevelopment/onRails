// Reads a Node test run's TAP report and says what each AC test did against the base (#750). Used by red-on-main.mjs.
export const RED = "red (assertion)";
export const GREEN = "green on base";
// A row the script can't prove red: the test never ran, or it failed with something other than an assertion.
export const cannotRun = (why) => `cannot-run (${why})`;

/**
 * The tests in a TAP report: { ok, name, skipped, code, errorName, error }. `code` and `error` come from the
 * failure's YAML block (its `code:`, `name:` and first `error:` line); a passing test has none.
 */
export function parseTap(text) {
  const tests = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].match(/^\s*(not ok|ok) \d+ - (.*?)(\s+# (SKIP|TODO).*)?$/);
    if (!head) continue;
    const test = { ok: head[1] === "ok", name: head[2], skipped: Boolean(head[3]) };
    for (let j = i + 1; j < lines.length && lines[j].trim() !== "..."; j++) {
      const line = lines[j].trim();
      const field = line.match(/^(code|name|error): (.*)$/);
      if (!field || (field[1] in test && field[1] !== "name")) continue;
      const value = field[2] === "|-" ? (lines[j + 1] ?? "").trim() : field[2].replace(/^(['"])(.*)\1$/, "$2");
      if (field[1] === "name") test.errorName = value;
      else test[field[1]] = value;
    }
    tests.push(test);
  }
  return tests;
}

/** The text with the worktree's own folder taken off every path, so a row names `cli/src/x.mjs`, not a temp folder. */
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

/** What the AC test `id` did, from the run's tests and its whole output. `base` names the side in a row's reason. */
export function verdict(id, tests, output, { tree, base }) {
  const test = tests.find((t) => t.name.startsWith(id) && !/\d/.test(t.name[id.length] ?? ""));
  const missing = (text) => missingThing(text, tree);
  if (!test) {
    const gone = missing(output);
    const first = shorten(output, tree).split("\n").map((l) => l.replace(/^#\s*/, "").trim()).find((l) => /error/i.test(l));
    return cannotRun(gone ? `${gone} is missing on ${base}` : `no result${first ? `: ${first.slice(0, 100)}` : ""}`);
  }
  if (test.skipped) return cannotRun("the test is skipped");
  if (test.ok) return GREEN;
  if (test.code === "ERR_ASSERTION") return RED;
  const gone = missing(`${test.error ?? ""}`);
  if (gone) return cannotRun(`${gone} is missing on ${base}`);
  const why = shorten(`${test.errorName ? `${test.errorName}: ` : ""}${test.error ?? "failed"}`, tree);
  return cannotRun(why.slice(0, 120));
}
