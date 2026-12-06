// The `encoded` and `ci` families of the exfil check (#1470), split from exfil.mjs for size. `encoded` fails an added
// encoded run, code that runs a string or a load of a computed name; the pipeline family fails any change to a
// pipeline, a hook or a package.json install script. An allow-line with the family's name and a file's exact path
// clears that one file. exfil.mjs's exfil() joins them with the `secret` family. It reads the pull request as data.
import { C_LIKE, blank, hunks, locate, printable, tail } from "./exfil.mjs";

// The `encoded` and `ci` families (#1470). Each finding's allow-line names its file's exact path.
// A base64 or hex piece with its padding. Pieces of 48 or more joined only by space, line breaks, quotes, `+` and
// commas add up to one blob, as decision 838-1's tree scan does, so a wrapped blob counts whole.
const PIECE = /[A-Za-z0-9+/_-]{48,}={0,2}/g;
const JOIN = /^[\s"'`+,]*$/;
const ESCAPES = /(?:\\(?:x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}))+/g;
const SCRIPT_LANG = /\.(?:py|rb|sh|bash|zsh)$/i;
const PY_RUNS = /(?<![\w$])(?:eval|exec\s*\()/g; // suspicious-code-allow dynamic-exec: #1470 rule regex, matched against patch text, never run https://github.com/jsmigendevelopment/onRails/issues/1470#issuecomment-7448994683
// Code that runs a string, read with comments and strings blanked, then the names a string can hide.
const RUNS_TEXT = [
  [/(?<![\w$])eval(?![\w$])/g, "eval"], // suspicious-code-allow dynamic-exec: #1470 rule regex, matched against patch text, never run https://github.com/jsmigendevelopment/onRails/issues/1470#issuecomment-7448994683
  [/(?<![\w$])Function(?![\w$])|\.\s*constructor\s*\(/g, "Function"], // suspicious-code-allow dynamic-exec: #1470 rule regex, matched against patch text, never run https://github.com/jsmigendevelopment/onRails/issues/1470#issuecomment-7448994683
  [/\b(?:runInThisContext|runInNewContext|runInContext|compileFunction)\b|\bnew\s+(?:[\w$]+\s*\.\s*)?Script\s*\(/g, "vm"],
];
const BY_NAME = /\[\s*(["'`])(eval|Function|constructor)\1\s*\]|(["'`])(?:node:)?vm\3/g;
const LOAD = /(?<![\w$])(?:import|require|getBuiltinModule)\s*\(/g;
const SPECIFIER = /(?:\bfrom|\bimport|(?:\brequire|\bimport|\bgetBuiltinModule)\s*\()\s*$/;
// A specifier that names a fixed module: a plain literal with no scheme but node:, or a relative file next to this one.
const LITERAL = /^\s*(?:"[^"\\\n]*"|'[^'\\\n]*'|`[^`\\$]*`)\s*$/;
const SCHEME = /^\s*["'`](?!node:)[a-z][a-z\d+.-]*:/i;
const NEAR = /^\s*new\s+URL\s*\(\s*(["'])\.\.?\/[^"'\\\n]*\1\s*,\s*import\.meta\.url\s*\)(?:\s*\.\s*href)?\s*$/;
const META_WRITE = /\bimport\s*\.\s*meta\b(?!\s*\.\s*(?:url|dirname|filename|resolve)\b)|\bimport\s*\.\s*meta\s*\.\s*url\s*[^\s=!<>]{0,3}=(?!=)/;
const CI_PATH = /(?:^|\/)(?:\.(?:github|husky|githooks|codex|circleci|buildkite|gitea|forgejo|woodpecker|lefthook(?:-local)?)\/|\.claude\/hooks\/|(?:\.?lefthook(?:-local)?\.(?:ya?ml|json[c5]?|toml)|\.pre-commit-(?:config|hooks)\.ya?ml|\.gitlab-ci\.ya?ml|\.travis\.ya?ml|azure-pipelines\.ya?ml|bitbucket-pipelines\.ya?ml|appveyor\.ya?ml|\.drone\.ya?ml|\.woodpecker\.ya?ml|Jenkinsfile|cloudbuild\.ya?ml)$)/i;
const PACKAGE = /(?:^|\/)package\.json$/i;
// Install scripts npm runs, and `scripts` itself, whose key a rename could turn on.
const INSTALL = new Set(["install", "preinstall", "postinstall", "prepare"]);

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
    const gap = blob ? flat.slice(blob.end, m.index) : "";
    if (blob && (!JOIN.test(gap) || /\n[ \t]*\n/.test(gap))) close();
    const hex = /^[\da-f]+$/i.test(m[0]);
    blob = blob ? { ...blob, length: blob.length + m[0].length, hex: blob.hex && hex } : { from: m.index, length: m[0].length, hex };
    blob.end = m.index + m[0].length;
  }
  close();
  return found;
}

/** Every `encoded` and `ci` finding in the API's file list, as { file, line?, family, thing, allow }. */
export function guarded(files) {
  const found = new Map();
  const add = (path, family, thing, line) => {
    const file = printable(path);
    found.set(JSON.stringify([file, line, family, thing]), { file, line, family, thing, allow: path });
  };
  const withPatch = files.filter(({ patch }) => typeof patch === "string");
  let safe;
  // `new URL` names a fixed file only while the pull request doesn't touch URL or import.meta.
  const urlSafe = () => safe ??= withPatch.every(({ filename, patch }) => !C_LIKE.test(filename) || hunks(patch).every(({ text, added }) => {
    const bare = blank(text, false).split("\n").filter((_, i) => added.has(i)).join("\n");
    const plain = blank(bare, true);
    const uses = plain.match(/(?<![\w$])URL(?![\w$])/g)?.length ?? 0;
    return uses === (plain.match(/(?<![\w$.])new\s+URL\s*\(/g)?.length ?? 0) && !/["'`]URL["'`]/.test(bare) && !META_WRITE.test(plain);
  }));
  for (const { filename, previous_filename: was, patch } of files) {
    const names = was && was !== filename ? [filename, was] : [filename];
    for (const path of names) {
      if (CI_PATH.test(path) || (PACKAGE.test(path) && (names.length > 1 || typeof patch !== "string"))) add(path, "ci", printable(path));
    }
    if (typeof patch !== "string") continue;
    if (PACKAGE.test(filename) && installChange(patch)) add(filename, "ci", printable(filename));
    for (const { start, text, added } of hunks(patch)) {
      const at = locate(text, added);
      const hit = (from, length, thing) => {
        const line = at(from, from + Math.max(length, 1) - 1);
        if (line >= 0) add(filename, "encoded", thing, start + line);
      };
      for (const { from, thing } of blobs(text, at)) hit(from, 1, thing);
      for (const m of text.matchAll(ESCAPES)) if (m[0].length >= 200) hit(m.index, m[0].length, "hex run");
      if (SCRIPT_LANG.test(filename)) {
        const script = /\.py$/i.test(filename) ? PY_RUNS : RUNS_TEXT[0][0];
        for (const m of text.replace(/^[ \t]*#.*$/gm, "").matchAll(script)) hit(m.index, m[0].length, "eval");
      }
      if (!C_LIKE.test(filename)) continue;
      const bare = blank(text, false), plain = blank(text, true);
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
    }
  }
  return [...found.values()].sort((a, b) => a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
}
