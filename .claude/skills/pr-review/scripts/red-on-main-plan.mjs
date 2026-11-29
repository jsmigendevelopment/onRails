// Decides which of the head's changed test files red-on-main.mjs copies into the base and runs, and words its report
// (#815). No git and no process in here: the script reads the files and owns every side effect.
import { posix } from "node:path";
import { GREEN, RED } from "./red-on-main-tap.mjs";

export const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|e2e|spec)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const TEST_NAMED = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const RUNNABLE = /\.(?:test|spec)\.[cm]?[jt]s$/;
const AC_TITLE = /\b(?:test|it|describe|suite)(?:\.\w+)?\(\s*(["'`])(AC-\d+-\d+)\b/g;
// An import statement of the package (its `from` starts a line or follows the line's `import`), read from `code(text)`, so
// the same words inside a string, a template literal or a comment never count: the stack packs' tests run under the pack's
// own runner. A file that imports `node:test` is a Node test, whatever else its text says.
const VITEST = /^[ \t]*(?:\}|import\b[^'"\n]*?)\s*from\s*(["'])vitest(?:\/[^"']*)?\1/m;
const NODE_TEST = /\b(?:from|import)\s*(["'])node:test\1/;
const KEEP = /\b(?:from|import|require)\s*\(?\s*$/;
const SPECIFIER = /\b(?:from|import|require)\s*\(?\s*(["'])(\.{1,2}\/[^"']+)\1/g;

export const NOT_RUN = "not run (vitest: run with the pack's own runner)";
const COPY_CAVEAT = "the head's copy of a file main has: its own changes may carry the fix";
export const COPY_GREEN = `${GREEN} (${COPY_CAVEAT})`;

export const idsIn = (text) => [...text.matchAll(AC_TITLE)].map((m) => m[2]);

/**
 * The text with the inside of every comment, string and template literal blanked (same length, same lines), except a
 * module name right after `from`, `import` or `require`. A fixture that holds a line like `import { it } from "vitest"`
 * is then no import. A regex literal is not read: one that holds a quote can only hide code, which counts less, never more.
 */
export function code(text) {
  let i = 0;
  const blank = (s) => s.replace(/[^\n]/g, " ");
  const quoted = (q) => {
    let j = i + 1;
    while (j < text.length && text[j] !== q && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
    return text[j] === q ? j + 1 : j;
  };
  const template = () => {
    let out = " ";
    i++;
    while (i < text.length && text[i] !== "`") {
      if (text[i] === "$" && text[i + 1] === "{") {
        i += 2;
        out += `  ${scan(true)} `; // the code inside `${}` is code; the `}` that ends it is left for this loop
        i++;
      } else {
        const step = text[i] === "\\" ? 2 : 1;
        out += blank(text.slice(i, i + step));
        i += step;
      }
    }
    i++;
    return `${out} `;
  };
  function scan(inBraces) {
    let out = "";
    let depth = 0;
    while (i < text.length) {
      const c = text[i];
      const two = text.slice(i, i + 2);
      let end = i + 1;
      if (two === "//" || two === "/*") {
        const stop = two === "//" ? text.indexOf("\n", i) : text.indexOf("*/", i + 2);
        end = stop < 0 ? text.length : stop + (two === "//" ? 0 : 2);
        out += blank(text.slice(i, end));
      } else if (c === '"' || c === "'") {
        end = quoted(c);
        out += KEEP.test(out) ? text.slice(i, end) : blank(text.slice(i, end));
      } else if (c === "`") {
        out += template();
        continue;
      } else if (inBraces && c === "}" && depth === 0) {
        return out;
      } else {
        depth += c === "{" ? 1 : c === "}" ? -1 : 0;
        out += c;
      }
      i = end;
    }
    return out;
  }
  return scan(false);
}

/** A Vitest file imports the package in its code (not in a string or a comment) and is not a Node test. */
export function isVitest(text) {
  const src = code(text);
  return VITEST.test(src) && !NODE_TEST.test(src);
}

/** Which of the `stayed` files the test at `path` imports by a relative path. */
const importsOf = (path, text, stayed) => {
  const found = [...code(text).matchAll(SPECIFIER)].map((m) => posix.normalize(posix.join(posix.dirname(path), m[2])));
  return [...new Set(found.filter((file) => stayed.includes(file)))];
};

/**
 * What to do with each changed file `{ path, status }`, with `show(side, path)` giving its text on "head" or "base":
 * `copy` (paths to put in the base's worktree), `targets` ({ path, status, ids, vitest, caveat } to report; `caveat` is
 * what a green row says) and `notes`.
 * A test file the base already has stays as the base has it, unless the head adds an AC test to it: that test exists
 * only in the head's copy. Copying every changed file let a fix that lives in a test file make a new test pass on main.
 */
export function plan(files, show) {
  const out = { copy: [], targets: [], notes: [] };
  const stayed = [];
  const texts = new Map();
  for (const { path, status } of files) {
    if (!TEST_NAMED.test(path)) {
      out.copy.push(path); // a helper or fixture the new tests need
      continue;
    }
    const text = show("head", path);
    const had = status === "A" ? [] : idsIn(show("base", path));
    const ids = [...new Set(idsIn(text))].filter((id) => !had.includes(id));
    const vitest = ids.length > 0 && isVitest(text);
    if (!ids.length || !(vitest || RUNNABLE.test(path))) {
      if (status === "A") out.copy.push(path);
      else {
        out.notes.push(`${path}: changed in the head; main's own version of it stays, so a fix inside it is not carried onto main.`);
        stayed.push(path);
      }
      continue;
    }
    out.targets.push({ path, status, ids, vitest, caveat: status === "M" ? COPY_GREEN : null });
    texts.set(path, text);
    if (vitest) out.notes.push(`${path}: a Vitest test, which needs the pack's install and its own runner, so it was not run here.`);
    else if (status === "A") out.notes.push(`${path}: a new file, so main has no version of it; the head's copy ran against main.`);
    else out.notes.push(`${path}: main has this file, but the new test is only in the head's copy, so that ran against main. A "green on base" row from it may be carried by the file's own changes.`);
    if (!vitest) out.copy.push(path);
  }
  // A new test may import a changed test file as a helper: it then runs against main's version of that helper.
  for (const target of out.targets.filter((t) => !t.vitest)) {
    const helpers = importsOf(target.path, texts.get(target.path), stayed);
    if (!helpers.length) continue;
    const parts = [...(target.caveat ? [COPY_CAVEAT] : []), `it imports ${helpers.join(", ")}, which ran as main has it, not as the head changed it`];
    target.caveat = `${GREEN} (${parts.join("; ")})`;
    out.notes.push(`${target.path}: imports ${helpers.join(", ")}, a test file the head changed; main's own version of it ran, so a "green on base" row from it may not see the head's change to it.`);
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
