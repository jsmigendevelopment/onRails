// The `encoded` and `ci` families of the exfil check (#1470), split from exfil.mjs for size. `encoded` fails an added
// encoded run, code that runs a string or a load of a computed name; the pipeline family fails any change to a
// pipeline, a hook or a package.json install script. An allow-line with the family's name and a file's exact path
// clears that one file. exfil.mjs's exfil() joins them with the `secret` family. It reads the pull request as data.
import { C_LIKE, blank, hunks, locate, printable, tail } from "./exfil.mjs";
import { CLOSE_AFTER_COMMENT, handlers, htmlComments } from "./exfil-guarded-html.mjs";

// The `encoded` and `ci` families (#1470). Each finding's allow-line names its file's exact path.
// A base64 or hex piece with its padding. Pieces of 48 or more joined only by space, line breaks, quotes, `+`, commas,
// parentheses and `.concat` add up to one blob, as decision 838-1's tree scan does, so a wrapped blob counts whole.
const PIECE = /[A-Za-z0-9+/_-]{48,}={0,2}/g;
const JOIN = /^(?:[\s"'`+,()]|\.concat\b)*$/;
// Pieces on one line or on consecutive lines also join across a trailing comment, a block comment, an unquoted key or
// a backslash continuation (#1626, #1630). A comment runs to the line's end, or to its first `*/`, so a long one can't
// be split many ways.
const GLUE_PARTS = String.raw`[\s"'\x60+,()\\]|\.concat\b|(?<![\w$"'\x60])[A-Za-z_$][\w$]*[ \t]*:|(?:\/\/|#)[^\n]*(?![^\n])|\/\*(?:[^*]|\*(?!\/))*\*\/`;
const GLUE = new RegExp(`^(?:${GLUE_PARTS})*$`);
// A quoted key joins base64 pieces too (#1630), but a hash list stays apart: hex never joins this way, and a padded
// piece or one that starts `sha<n>-` (an integrity hash) is a whole value. A key holds no colon, so it parses one way.
const KEYED = new RegExp(`^(?:${GLUE_PARTS}|["'][^"'\\n:]{0,200}["'][ \\t]*:)*$`);
const WHOLE = /^sha\d+-|=$/;
const ESCAPES = /(?:\\(?:x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|u\{[0-9a-fA-F]+\}|[0-7]{1,3}))+/g;
const SCRIPT_LANG = /\.(?:py|rb|sh|bash|zsh)$/i;
// Dotfiles a shell runs: at login, in a new shell, or direnv on `cd` (#1630).
const SHELL_DOTFILE = /(?:^|\/)\.(?:envrc|bashrc|bash_profile|bash_login|bash_logout|profile|zshrc|zshenv|zprofile|zlogin|zlogout|kshrc|mkshrc)$/i;
// A file with no extension is read by its `#!` line (#1626); with that line not shown, as a shell script.
const NO_EXTENSION = /(?:^|\/)[^./]+$/;
const SHEBANG = /^#![ \t]*(\S+)((?:[ \t]+\S+)*)/;
// SVG runs its scripts and handlers too (#1630), and XML may name the tag with a prefix.
const HTML = /\.(?:x?html?|svg)$/i;
const SCRIPT_TAG = /<(\/?)(?:[\w-]{1,40}:)?script\b[^>]*>?/gi;
const PY_RUNS = /(?<![\w$])(?:eval|exec\s*\()/g; // suspicious-code-allow dynamic-exec: #1470 rule regex, matched against patch text, never run https://github.com/jsmigendevelopment/onRails/issues/1470#issuecomment-7522009774
// Code that runs a string, read with comments and strings blanked, then the names a string can hide.
const RUNS_TEXT = [
  [/(?<![\w$])eval(?![\w$])/g, "eval"], // suspicious-code-allow dynamic-exec: #1470 rule regex, matched against patch text, never run https://github.com/jsmigendevelopment/onRails/issues/1470#issuecomment-7522009774
  [/(?<![\w$])Function(?![\w$])|\.\s*constructor\s*(?:\??\.\s*(?:call|apply|bind)(?![\w$])|(?:\?\.\s*)?\()/g, "Function"], // suspicious-code-allow dynamic-exec: #1470 rule regex, matched against patch text, never run https://github.com/jsmigendevelopment/onRails/issues/1470#issuecomment-7522009774
  [/\b(?:runInThisContext|runInNewContext|runInContext|compileFunction)\b|\bnew\s+(?:[\w$]+\s*\.\s*)?Script\s*\(/g, "vm"],
];
const BY_NAME = /\[\s*(["'`])(eval|Function|constructor)\1\s*\]|(["'`])(?:node:)?vm\3/g;
// A Worker may be reached through a property, `new globalThis.Worker(…)` (#1630); the hops are bounded, so it stays linear.
const LOAD = /(?<![\w$])(?:import|require|getBuiltinModule)\s*(?:\?\.\s*)?\(|(?<![\w$.])new\s+(?:[\w$]+\s*\??\.\s*){0,8}(?:Shared)?Worker\s*\(/g;
// A loader handed on with call, apply or bind: its name can't be read, so it counts as computed (#1626).
const CALLED = /(?<![\w$])(?:require|getBuiltinModule)\s*\??\.\s*(?:call|apply|bind)(?![\w$])/g;
// A loader read through a bracket (its `call` key) or a closing parenthesis (a comma list in parentheses) is handed on
// (#1630). Aliasing it to a variable stays out of scope, as #1470 left it.
const BARE = /(?<![\w$])(?:require|getBuiltinModule)\s*(?:(?:\?\.\s*)?\[|\))/g;
// Interpreters a `#!` line names that read with one language's rules; any other reads with all of them (#1630).
const JS_BANG = /^(?:node(?:js)?|deno|bun|tsx|ts-node)$/, PY_BANG = /^python[\d.]*$/, SH_BANG = /^(?:sh|bash|zsh|dash|ksh|mksh|ash)$/;
const PY_LOADS = /(?<!\w)(?:__import__|import_module)(?!\w)/g;
const SPECIFIER = /(?:\bfrom|\bimport|(?:\brequire|\bimport|\bgetBuiltinModule)\s*(?:\?\.\s*)?\()\s*$/;
// A specifier that names a fixed module: a plain literal with no scheme but node:, or a relative file next to this one.
const LITERAL = /^\s*(?:"[^"\\\n]*"|'[^'\\\n]*'|`[^`\\$]*`)\s*$/;
const SCHEME = /^\s*["'`](?!node:)[a-z][a-z\d+.-]*:/i;
const NEAR = /^\s*new\s+URL\s*\(\s*(["'])\.\.?\/[^"'\\\n]*\1\s*,\s*import\.meta\.url\s*\)(?:\s*\.\s*href)?\s*$/;
const META_WRITE = /\bimport\s*\.\s*meta\b(?!\s*\.\s*(?:url|dirname|filename|resolve)\b)|\bimport\s*\.\s*meta\s*\.\s*url\s*[^\s=!<>]{0,3}=(?!=)/;
// An agent settings file can define hooks and commands, so it counts like a hook (#1472); `.codex/` holds hooks.json.
// MCP, other agents' settings and folder-open tasks start commands too, and a file named `.claude` can be a link (#1636).
const CI_PATH = /(?:^|\/)(?:\.(?:github|husky|githooks|codex|circleci|buildkite|gitea|forgejo|woodpecker|lefthook(?:-local)?)\/|\.claude\/hooks\/|(?:\.claude\/settings(?:\.local)?\.json|\.mcp\.json|\.gemini\/settings\.json|\.cursor\/mcp\.json|\.vscode\/tasks\.json|\.(?:claude|codex|github)|\.?lefthook(?:-local)?\.(?:ya?ml|json[c5]?|toml)|\.pre-commit-(?:config|hooks)\.ya?ml|\.gitlab-ci\.ya?ml|\.travis\.ya?ml|azure-pipelines\.ya?ml|bitbucket-pipelines\.ya?ml|appveyor\.ya?ml|\.drone\.ya?ml|\.woodpecker\.ya?ml|Jenkinsfile|cloudbuild\.ya?ml)$)/i;
const PACKAGE = /(?:^|\/)package\.json$/i;
// Install scripts npm runs, and `scripts` itself, whose key a rename could turn on.
const INSTALL = new Set(["install", "preinstall", "postinstall", "prepare", "prepublish", "preprepare", "postprepare"]);

// How far a load's argument is read. A bound keeps a patch of unclosed calls linear (#1470 security review), and is
// long enough for a literal path or `new URL(…)` wrapped over a few lines.
const ARG_CAP = 300;

/** The first argument of the call whose `(` ends at `at`, as `bare` (comments blanked) shows it, or null. */
function argument(bare, plain, at) {
  let depth = 0;
  for (let i = at; i < Math.min(plain.length, at + ARG_CAP); i++) {
    if ("([{".includes(plain[i])) depth++;
    else if ((")]}".includes(plain[i]) && depth-- === 0) || (plain[i] === "," && depth === 0)) return bare.slice(at, i);
  }
  return null; // Not closed within the cap or the hunk, so it can't be shown to be fixed: a computed load.
}

/** True when a hunk of a package.json adds or removes a line of an install script, or of a key it can't name. */
function installChange(patch) {
  const name = (string) => {
    try {
      return JSON.parse(string);
    } catch {
      return "install"; // Not valid JSON, so it can't be shown to be another key.
    }
  };
  for (const side of ["+", "-"]) for (const { text, added } of hunks(patch, side)) {
    const at = locate(text, added);
    const tokens = [...text.matchAll(/"(?:[^"\\\n]|\\.)*"|:/g)];
    const keyed = (i) => tokens[i + 1]?.[0] === ":" && !text.slice(tokens[i].index + tokens[i][0].length, tokens[i + 1].index).trim();
    if (tokens[0]?.[0].startsWith('"') && !keyed(0) && at(tokens[0].index, tokens[0].index) >= 0) return true;
    for (const [i, token] of tokens.entries()) {
      if (token[0] !== ":") continue;
      const key = i > 0 && keyed(i - 1) ? name(tokens[i - 1][0]) : null;
      const from = key === null ? 0 : tokens[i - 1].index;
      if (key === "scripts" && at(from, token.index) >= 0) return true;
      if (key !== null && !INSTALL.has(key)) continue;
      const value = tokens[i + 1];
      if (at(from, value && value[0] !== ":" ? value.index + value[0].length - 1 : text.length - 1) >= 0) return true;
    }
  }
  return false;
}

/** True when the text between two pieces joins them into one blob. Two hex pieces join only the plain way (#1626), and
 * a quoted key joins neither a whole value nor one after it (#1630). */
function joins(gap, hex, before, after) {
  if (/\n[ \t]*\n/.test(gap)) return false;
  if (JOIN.test(gap)) return true;
  if (hex || gap.indexOf("\n") !== gap.lastIndexOf("\n")) return false;
  return GLUE.test(gap) || (!WHOLE.test(before) && !WHOLE.test(after) && KEYED.test(gap));
}

/** The encoded blobs of 200 or more characters in a hunk's added lines, as { from, thing }. `at` finds a span's added
 * line. A blank line, or any other text between two pieces, ends a blob. */
function blobs(text, at) {
  const flat = text.replace(/\\[nrt]/g, "  "); // A `\n` escape inside one string joins its pieces too.
  const found = [];
  let blob = null;
  const close = () => {
    if (blob?.length >= 200) found.push({ from: blob.from, thing: blob.hex ? "hex run" : "base64 run" });
    blob = null;
  };
  for (const m of flat.matchAll(PIECE)) {
    if (!/[A-Za-z0-9]/.test(m[0]) || at(m.index, m.index + m[0].length - 1) < 0) continue;
    const hex = /^[\da-f]+$/i.test(m[0]);
    if (blob && !joins(flat.slice(blob.end, m.index), blob.hex && hex, blob.last, m[0])) close();
    blob = blob ? { ...blob, length: blob.length + m[0].length, hex: blob.hex && hex } : { from: m.index, length: m[0].length, hex };
    blob.end = m.index + m[0].length;
    blob.last = m[0];
  }
  close();
  return found;
}

/** How a file's code is read: "js", "py", "sh", "any" (every language's rules) or null, from its name or, with no
 * extension, its `#!` line (#1626, #1630). */
function language(filename, patch) {
  if (C_LIKE.test(filename) || HTML.test(filename)) return "js";
  if (/\.py$/i.test(filename)) return "py";
  if (SCRIPT_LANG.test(filename) || SHELL_DOTFILE.test(filename)) return "sh";
  if (!NO_EXTENSION.test(filename) || typeof patch !== "string") return null;
  const first = hunks(patch).find(({ start }) => start === 1);
  if (!first) return "sh"; // The `#!` line isn't shown, so it can't be shown not to be a shell script.
  const [, path, rest] = SHEBANG.exec(first.text.split("\n")[0]) ?? [];
  if (!path) return null;
  let name = path.split("/").pop();
  if (name === "env") name = rest.trim().split(/\s+/).find((word) => word && !word.startsWith("-") && !word.includes("=")) ?? "";
  if (JS_BANG.test(name)) return "js";
  if (PY_BANG.test(name)) return "py";
  return SH_BANG.test(name) ? "sh" : "any"; // An interpreter it doesn't know could read any language (fail closed).
}

/** A hunk's `<script>` bodies when it starts `inside` one or not, the rest blanked to the same length. As a browser reads
 * it, only `</script` ends a script and only `<script` starts one, so a tag inside a script's string changes nothing. */
function regions(text, inside) {
  const out = (part, keep) => (keep ? part : part.replace(/[^\n]/g, " "));
  let from = 0, read = "";
  for (const m of text.matchAll(SCRIPT_TAG)) {
    read += out(text.slice(from, m.index), inside) + out(m[0], false);
    inside = !m[1];
    from = m.index + m[0].length;
  }
  return read + out(text.slice(from), inside);
}

/** The texts JavaScript's rules read in a hunk: a `#!` line blanked; for HTML, since a hunk can't show whether it starts
 * inside a script, the whole hunk and its scripts read from either start, each finding kept (fail closed, #1626). */
function scriptTexts(filename, start, text) {
  if (HTML.test(filename)) return [text, regions(text, true), regions(text, false)];
  return [start === 1 ? text.replace(/^#![^\n]*/, (line) => " ".repeat(line.length)) : text];
}

/** Every text JavaScript's rules read in a hunk: scriptTexts, an HTML or SVG hunk's handler values (#1630), and each
 * read again with HTML-like comments as line comments, as a classic script and CommonJS read them (#1630). */
function jsTexts(filename, start, text) {
  const texts = scriptTexts(filename, start, text);
  if (HTML.test(filename)) texts.push(handlers(text));
  if (!text.includes("<!--") && !text.includes("-->")) return texts;
  return [...texts, ...texts.map(htmlComments)];
}

/** Every `encoded` and `ci` finding in the API's file list, as { file, line?, family, thing, allow }. */
export function guarded(files) {
  const found = new Map();
  const add = (path, family, thing, line) => {
    const file = printable(path);
    found.set(JSON.stringify([file, line, family, thing]), { file, line, family, thing, allow: path });
  };
  const languages = new Map(files.map(({ filename, patch }) => [filename, language(filename, patch)]));
  const withPatch = files.filter(({ patch }) => typeof patch === "string");
  let safe;
  // `new URL` names a fixed file only while the pull request doesn't touch URL or import.meta.
  const urlSafe = () => safe ??= withPatch.every(({ filename, patch }) => languages.get(filename) !== "js" || hunks(patch).every(({ start, text, added }) => scriptTexts(filename, start, text).every((script) => {
    const bare = blank(script, false).split("\n").filter((_, i) => added.has(i)).join("\n");
    const plain = blank(bare, true);
    const uses = plain.match(/(?<![\w$])URL(?![\w$])/g)?.length ?? 0;
    return uses === (plain.match(/(?<![\w$.])new\s+URL\s*\(/g)?.length ?? 0) && !/["'`]URL["'`]/.test(bare) && !META_WRITE.test(plain);
  })));
  for (const { filename, previous_filename: was, patch } of files) {
    const names = was && was !== filename ? [filename, was] : [filename];
    for (const path of names) {
      if (CI_PATH.test(path) || (PACKAGE.test(path) && (names.length > 1 || typeof patch !== "string"))) add(path, "ci", printable(path));
    }
    if (typeof patch !== "string") continue;
    if (PACKAGE.test(filename) && installChange(patch)) add(filename, "ci", printable(filename));
    const lang = languages.get(filename);
    for (const { start, text, added } of hunks(patch)) {
      const at = locate(text, added);
      const hit = (from, length, thing) => {
        const line = at(from, from + Math.max(length, 1) - 1);
        if (line >= 0) add(filename, "encoded", thing, start + line);
      };
      for (const { from, thing } of blobs(text, at)) hit(from, 1, thing);
      for (const m of text.matchAll(ESCAPES)) if (m[0].length >= 200) hit(m.index, m[0].length, "hex run");
      if (lang === "py" || lang === "sh" || lang === "any") {
        // Comments are blanked, not cut, so each match keeps its place and its line. Python's eval rule covers the shell's.
        const code = text.replace(/^[ \t]*#.*$/gm, (line) => " ".repeat(line.length));
        for (const m of code.matchAll(lang === "sh" ? RUNS_TEXT[0][0] : PY_RUNS)) hit(m.index, m[0].length, "eval");
        if (lang !== "sh") for (const m of code.matchAll(PY_LOADS)) hit(m.index, m[0].length, "computed import");
      }
      if (lang !== "js" && lang !== "any") continue;
      for (const m of text.matchAll(CLOSE_AFTER_COMMENT)) hit(m.index, m[0].length, "HTML-like comment");
      for (const script of jsTexts(filename, start, text)) {
        const bare = blank(script, false), plain = blank(script, true);
        for (const [pattern, thing] of RUNS_TEXT) for (const m of plain.matchAll(pattern)) {
          if (!(m[0] === "Function" && /instanceof\s*$/.test(tail(plain, m.index)))) hit(m.index, m[0].length, thing);
        }
        // Only a bracket in code, or a module name, counts: the same text inside a string is data.
        for (const m of bare.matchAll(BY_NAME)) {
          if (m[2] ? plain[m.index] === "[" : SPECIFIER.test(tail(plain, m.index))) hit(m.index, m[0].length, m[2] === "constructor" ? "Function" : m[2] ?? "vm");
        }
        for (const m of plain.matchAll(LOAD)) {
          const end = m.index + m[0].length, spec = argument(bare, plain, end);
          const fixed = spec !== null && (LITERAL.test(spec) ? !SCHEME.test(spec) : NEAR.test(spec) && urlSafe());
          if (!fixed) hit(m.index, end - m.index + (spec?.length ?? 0), "computed import");
        }
        for (const pattern of [CALLED, BARE]) for (const m of plain.matchAll(pattern)) hit(m.index, m[0].length, "computed import");
      }
    }
  }
  return [...found.values()].sort((a, b) => a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
}
