// Decides which of the head's changed test files red-on-main.mjs copies into the base and runs, and words its report
// (#815). No git and no process in here: the script reads the files and owns every side effect.
import { GREEN, RED } from "./red-on-main-tap.mjs";

export const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|e2e|spec)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const TEST_NAMED = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const RUNNABLE = /\.(?:test|spec)\.[cm]?[jt]s$/;
const AC_TITLE = /\b(?:test|it|describe|suite)(?:\.\w+)?\(\s*(["'`])(AC-\d+-\d+)\b/g;
// An import statement of the package (its `from` starts a line or follows the line's `import`), never the word inside a
// string: the stack packs' tests run under the pack's own runner.
const VITEST = /^[ \t]*(?:\}|import\b[^'"\n]*?)\s*from\s*(["'])vitest(?:\/[^"']*)?\1/m;

export const NOT_RUN = "not run (vitest: run with the pack's own runner)";
export const COPY_GREEN = `${GREEN} (the head's copy of a file main has: its own changes may carry the fix)`;

export const idsIn = (text) => [...text.matchAll(AC_TITLE)].map((m) => m[2]);

/**
 * What to do with each changed file `{ path, status }`, with `show(side, path)` giving its text on "head" or "base":
 * `copy` (paths to put in the base's worktree), `targets` ({ path, status, ids, vitest } to report) and `notes`.
 * A test file the base already has stays as the base has it, unless the head adds an AC test to it: that test exists
 * only in the head's copy. Copying every changed file let a fix that lives in a test file make a new test pass on main.
 */
export function plan(files, show) {
  const out = { copy: [], targets: [], notes: [] };
  for (const { path, status } of files) {
    if (!TEST_NAMED.test(path)) {
      out.copy.push(path); // a helper or fixture the new tests need
      continue;
    }
    const text = show("head", path);
    const had = status === "A" ? [] : idsIn(show("base", path));
    const ids = [...new Set(idsIn(text))].filter((id) => !had.includes(id));
    const vitest = ids.length > 0 && VITEST.test(text);
    if (!ids.length || !(vitest || RUNNABLE.test(path))) {
      if (status === "A") out.copy.push(path);
      else out.notes.push(`${path}: changed in the head; main's own version of it stays, so a fix inside it is not carried onto main.`);
      continue;
    }
    out.targets.push({ path, status, ids, vitest });
    if (vitest) out.notes.push(`${path}: a Vitest test, which needs the pack's install and its own runner, so it was not run here.`);
    else if (status === "A") out.notes.push(`${path}: a new file, so main has no version of it; the head's copy ran against main.`);
    else out.notes.push(`${path}: main has this file, but the new test is only in the head's copy, so that ran against main. A "green on base" row from it may be carried by the file's own changes.`);
    if (!vitest) out.copy.push(path);
  }
  return out;
}

const cell = (text) => text.replaceAll("|", "\\|").replaceAll("\n", " ");

/** The table, the counts and the notes. `cannot` is how many rows are cannot-run, which decides the exit code. */
export function report(rows, notes, { headSha, baseSha, base }) {
  const out = [`Head ${headSha.slice(0, 12)} against ${base} ${baseSha.slice(0, 12)}: ${rows.length} new AC test${rows.length === 1 ? "" : "s"}, run in one detached worktree of the base.`, ""];
  out.push("| AC | On main | Test file |", "| --- | --- | --- |");
  for (const row of rows) out.push(`| ${row.id} | ${cell(row.result)} | ${row.path} |`);
  const count = (pred) => rows.filter((r) => pred(r.result)).length;
  const cannot = count((r) => r.startsWith("cannot-run"));
  const notRun = count((r) => r === NOT_RUN);
  out.push("", `${count((r) => r === RED)} ${RED}, ${count((r) => r.startsWith(GREEN))} ${GREEN}, ${cannot} cannot-run.`);
  if (notRun) out.push(`${notRun} ${NOT_RUN}: it is not a cannot-run, and not proof of red either.`);
  if (cannot) out.push("A cannot-run row has not failed by assertion on main: it only shows the code under test is not written yet.");
  if (notes.length) out.push("", "Notes:", ...notes.map((note) => `- ${note}`));
  return { text: out.join("\n"), cannot };
}
