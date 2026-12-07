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
// own runner. A file that imports `node:test` is a Node test, whatever else its text says. No quantifier in these patterns
// can match the same characters as the one next to it (a line of `import` and 40,000 spaces is read in a straight line).
const VITEST = /^[ \t]*(?:\}\s*from\b|import\b[^'"\n]*?\bfrom\b)\s*(["'])vitest(?:\/[^"']*)?\1/m;
const NODE_TEST = /\b(?:from|import|require)\s*(?:\(\s*)?(["'])node:test\1/;
const KEEP = /\b(?:from|import|require)\s*(?:\(\s*)?$/;
const SPECIFIER = /\b(?:from|import|require)\s*(?:\(\s*)?(["'])(\.{1,2}\/[^"']+)\1/g;
// `${` nested deeper than this is not read (no real file nests 100 deep): the reading stops and the file runs (#846).
const MAX_NEST = 1000;
const EXTENSIONS = ["", ".mjs", ".cjs", ".js", ".mts", ".cts", ".ts", ".jsx", ".tsx"];

export const NOT_RUN = "not run (vitest: run with the pack's own runner)";
const COPY_CAVEAT = "the head's copy of a file main has: its own changes may carry the fix";
export const COPY_GREEN = `${GREEN} (${COPY_CAVEAT})`;

export const idsIn = (text) => [...text.matchAll(AC_TITLE)].map((m) => m[2]);

/**
 * The text with the inside of every comment, string and template literal blanked (same length, same lines), except a
 * module name right after `from`, `import` or `require`, and whether that reading can be trusted. A fixture that holds a
 * line like `import { it } from "vitest"` is then no import. A regex literal is not read, and a quote, a backtick or a `/*`
 * inside one can flip what is read as code: so the reading is `plain` only when no `/` is left in the code (a regex
 * literal, a division and a JSX tag all leave one). Past `MAX_NEST` levels of `${` it stops: `deep` is true and `src` is the
 * text unread, so no caller trusts a half reading.
 */
export function read(text) {
  let i = 0;
  let plain = true;
  let deep = false;
  let nest = 0;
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
        if (nest >= MAX_NEST) {
          deep = true;
          i = text.length;
          return out;
        }
        nest++;
        out += `  ${scan(true)} `; // the code inside `${}` is code; the `}` that ends it is left for this loop
        nest--;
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
    // The last 40 characters of `out`, each whitespace run as one space: all `KEEP` looks at, so a string never rescans
    // the text read so far (that was quadratic in the number of strings).
    let tail = "";
    let depth = 0;
    const add = (piece) => {
      out += piece;
      tail = (tail + piece).replace(/\s+/g, " ").slice(-40);
    };
    while (i < text.length) {
      const c = text[i];
      const two = text.slice(i, i + 2);
      let end = i + 1;
      if (two === "//" || two === "/*") {
        const stop = two === "//" ? text.indexOf("\n", i) : text.indexOf("*/", i + 2);
        end = stop < 0 ? text.length : stop + (two === "//" ? 0 : 2);
        add(blank(text.slice(i, end)));
      } else if (c === '"' || c === "'") {
        end = quoted(c);
        add(KEEP.test(tail) ? text.slice(i, end) : blank(text.slice(i, end)));
      } else if (c === "`") {
        add(template());
        if (deep) return out;
        continue;
      } else if (inBraces && c === "}" && depth === 0) {
        return out;
      } else {
        if (c === "/") plain = false;
        depth += c === "{" ? 1 : c === "}" ? -1 : 0;
        add(c);
      }
      i = end;
    }
    return out;
  }
  const src = scan(false);
  return deep ? { src: text, plain: false, deep } : { src, plain };
}

export const code = (text) => read(text).src;

/**
 * A Vitest file imports the package in its code (not in a string or a comment) and is not a Node test. It fails safe: a
 * file is never skipped on a reading that may be wrong. Any `node:test` in the raw text (an import, a `require`, an
 * `import()`, in any quote) keeps the file running unless the reading is `plain`, where the blanked text shows no such
 * import in the code. Otherwise a regex literal could flip what is code and show a fixture's Vitest import as one.
 */
export function isVitest(text) {
  const { src, plain, deep } = read(text);
  if (deep) return false;
  if (!VITEST.test(src) || NODE_TEST.test(src)) return false;
  return plain || !/node:test/.test(text);
}

/** Which of the `stayed` files the test at `path` imports by a relative path. */
const importsOf = (path, text, stayed) => {
  // A specifier may leave off the extension or end in a query or fragment: try it as written (a file name can hold `#` or
  // `?`) and without the query, each with the usual extensions.
  const at = (spec) => posix.normalize(posix.join(posix.dirname(path), spec));
  const found = [...code(text).matchAll(SPECIFIER)].flatMap((m) => [at(m[2]), at(m[2].replace(/[?#].*$/, ""))]);
  return [...new Set(found.flatMap((file) => EXTENSIONS.map((ext) => file + ext).filter((name) => stayed.includes(name))))];
};

/** The changed helpers (`modified`) that `start` reaches by relative imports, directly or through other copied files. */
function reached(start, text, copied, modified, show) {
  const seen = new Set([start]);
  const queue = [[start, text]];
  const found = [];
  while (queue.length) {
    const [path, body] = queue.shift();
    for (const next of importsOf(path, body, copied).filter((p) => !seen.has(p))) {
      seen.add(next);
      if (modified.includes(next)) found.push(next);
      queue.push([next, show("head", next)]);
    }
  }
  return found;
}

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
  const modified = [];
  const texts = new Map();
  for (const { path, status } of files) {
    if (!TEST_NAMED.test(path)) {
      out.copy.push(path); // a helper or fixture the new tests need
      if (status !== "A") modified.push(path);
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
  // A new test may import a helper the head modified: the head's copy of it ran, and may hold the fix (#1656). Or it may
  // import a changed test file as a helper: it then runs against main's version of that helper.
  for (const target of out.targets.filter((t) => !t.vitest)) {
    const changed = modified.length ? reached(target.path, texts.get(target.path), out.copy, modified, show) : [];
    const helpers = importsOf(target.path, texts.get(target.path), stayed);
    if (!changed.length && !helpers.length) continue;
    const parts = target.caveat ? [COPY_CAVEAT] : [];
    if (changed.length) {
      parts.push(`it imports ${changed.join(", ")}, which ran as the head changed it, so green may be carried by its changes`);
      out.notes.push(`${target.path}: imports ${changed.join(", ")}, a helper the head changed; the head's copy of it ran against main, so a "green on base" row from it may be carried by the helper's changes.`);
    }
    if (helpers.length) {
      parts.push(`it imports ${helpers.join(", ")}, which ran as main has it, not as the head changed it`);
      out.notes.push(`${target.path}: imports ${helpers.join(", ")}, a test file the head changed; main's own version of it ran, so a "green on base" row from it may not see the head's change to it.`);
    }
    target.caveat = `${GREEN} (${parts.join("; ")})`;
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
