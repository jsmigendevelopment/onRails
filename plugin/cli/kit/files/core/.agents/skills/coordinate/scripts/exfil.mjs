// A fixed-rule check, not a model, for new ways data can leave (#1449). This part holds the shared core and the `secret`
// family (#1481): a new read of an environment name, a credential path or a secrets API in a pull request's added lines.
// Only the closing issue's body, from a trusted author and editor, can allow one: `Allows: secret <name or path>`.
// pr-rules.mjs runs it from main. It reads the pull request as data and runs none of it. Names built at run time,
// non-secret `$VAR` shell names and binary non-code files are not seen: the security review is the check for those.
// exfil-guarded.mjs holds the `encoded` and pipeline families (#1470), exfil-hosts.mjs the `host` family (#1482), and
// exfil() joins them with this one.
import { refusedFor } from "../../ask/scripts/body-record.mjs";
import { repoTrust, repositoryOwner, verifiedText } from "../../ask/scripts/github-records.mjs";
import { guarded } from "./exfil-guarded.mjs";
import { covers, hostFindings } from "./exfil-hosts.mjs";
import { localMergeBase } from "./lane-evidence.mjs";
import { checkoutRoot, git } from "./pr-size-trust.mjs";

const PROSE = /\.(?:md|txt|rst)$/i;
const MDX = /\.mdx$/i;
const IGNORE_FILE = /(?:^|\/)\.(?:git|docker|npm|prettier|eslint)ignore$/;
// Comments and strings are read with JavaScript's rules in these.
export const C_LIKE = /\.(?:[cm]?[jt]sx?|mdx|vue|svelte|astro|go)$/i;
// Main's files whose names count as read. Make and Rust files stay out: their reads count only as a pull request's added lines.
const CODE = /(?:\.(?:[cm]?[jt]sx?|mdx|vue|svelte|astro|go|py|rb|sh|bash|zsh|ps1|ya?ml|toml)|(?:^|\/)Dockerfile)$/i;
// Make reads `$(NAME)` and `${NAME}`; these files, and the shell's, can dump the whole environment with a command.
const MAKE = /(?:\.mk|(?:^|\/)(?:GNU)?[Mm]akefile)$/;
const SHELLISH = /(?:\.(?:sh|bash|zsh|ya?ml|mk)|(?:^|\/)(?:Dockerfile|(?:GNU)?[Mm]akefile))$/i;
// What main reads only here, in a test, proves nothing about what the app reads (#1584).
export const NOT_BASE = /^cli\/test\/|(?:^|\/)(?:fixtures|__fixtures__|__tests__|tests?)\/|\.(?:test|spec)\.[^/]*$|_test\.go$/;
export const LOCAL_ONLY = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_NO_REPLACE_OBJECTS: "1" };

const SENSITIVE = /TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL|AUTH/i;
// Space and comments, which may sit between the parts of a read.
const GAP = String.raw`(?:\s|\/\*(?:[^*]|\*(?!\/)){0,300}\*\/|\/\/[^\n]{0,300}\n)*`;
const PROCESS_MODULE = String.raw`["'\`](?:node:)?process["'\`]`;
const ENV_OBJECT = new RegExp(String.raw`(?<![\w$])(?:(?:process|require${GAP}\(${GAP}${PROCESS_MODULE}${GAP}\))${GAP}(?:\??\.${GAP}env|(?:\?\.${GAP})?\[${GAP}["'\`]env["'\`]${GAP}\])|(?:import\.meta|Bun|Deno)\s*\??\.\s*env)(?![\w$])`, "g");
// `process` itself handed on: a default or namespace import, a required module, or the bare name as a value.
const PROCESS_TAKEN = new RegExp(String.raw`\bimport${GAP}(?:\*${GAP}as${GAP})?[\w$]+${GAP}(?:,${GAP}\{[^{}]{0,500}\}${GAP})?from${GAP}${PROCESS_MODULE}|(?<![\w$.])(?:require|import)${GAP}\(${GAP}${PROCESS_MODULE}${GAP}\)(?!${GAP}\??\.${GAP}[\w$])`, "g");
const PROCESS_VALUE = /(?<![\w$])(?<!\btypeof\s+)process(?![\w$])(?!\s*(?:\??\.|\[|\())/g;
const MEMBER = /^(?:\s*\??\.\s*get\(\s*["'`]([A-Za-z_]\w*)["'`]|\s*\??\.\s*([A-Za-z_]\w*)(?![\w$(\\]|[^\x00-\x7f])|\s*(?:\?\.\s*)?\[\s*["'`]([A-Za-z_]\w*)["'`]\s*\])/;
// `env` taken from process under a bare name.
const ENV_TAKEN = /\{[^{}]{0,200}(?<![\w$])env(?![\w$])[^{}]{0,200}\}\s*(?:=\s*process(?![\w$.[])|from\s*["'](?:node:)?process["'])/g;
// A child gets its environment: `env:` in the options of one of these calls, imported in the same file from the real
// module, by name or through its namespace. Anything else may be the pull request's own function (#1481).
const CHILD_CALLS = new Set(["exec", "execSync", "execFile", "execFileSync", "execa", "execaSync", "execaCommand", "execaCommandSync", "fork", "spawn", "spawnSync"]);
const ENV_KEY = /[{,]\s*env\s*:\s*$/;
const CHILD_MODULE = String.raw`["'](?:(?:node:)?child_process|execa)["']`;
const CHILD_NAMES = new RegExp(String.raw`\bimport\s*\{([^{}]{0,500})\}\s*from\s*${CHILD_MODULE}|\b(?:const|let|var)\s*\{([^{}]{0,500})\}\s*=\s*require\(\s*${CHILD_MODULE}\s*\)`, "g");
const CHILD_SPACE = new RegExp(String.raw`\bimport\s*(?:\*\s*as\s+)?([\w$]+)\s*from\s*${CHILD_MODULE}|\b(?:const|let|var)\s+([\w$]+)\s*=\s*require\(\s*${CHILD_MODULE}\s*\)`, "g");

/** The child calls `text` (comments blanked) imports by name, and the names it binds the modules to. `code`, the same
 * text with strings blanked too, shows which statements are code and not text inside a string. */
function childImports(text, code = text) {
  const names = new Set(), spaces = new Set();
  for (const m of text.matchAll(CHILD_NAMES)) {
    if (code[m.index] === " ") continue;
    for (const part of (m[1] ?? m[2]).split(",")) {
      const [, from, as] = /^\s*([\w$]+)(?:\s*(?:as\s|:)\s*([\w$]+))?\s*$/.exec(part) ?? [];
      if (CHILD_CALLS.has(from)) names.add(as ?? from);
    }
  }
  for (const m of text.matchAll(CHILD_SPACE)) if (code[m.index] !== " ") spaces.add(m[1] ?? m[2]);
  return { names, spaces };
}
// A direct call, or a child call through a namespace: the only uses of an exempt name that can't rebind it.
const CALL = String.raw`\s*(?:\?\.\s*)?\(|\s*\??\.\s*(?:${[...CHILD_CALLS].join("|")})\s*(?:\?\.\s*)?\(`;
/** A test for any other use of `name` in added code: a parameter, key, string or argument may rebind it, so it fails closed. */
const binding = (name) => new RegExp(String.raw`(?<![\w$.])${name.replaceAll("$", "\\$")}(?![\w$])(?!${CALL})`);
// Each captures the name it reads.
const NAMES = [
  /(?<!["'`/\s]\.)(?<![\w$])env\??\.([A-Z][A-Z0-9_]*)(?![\w$(])/g,
  /(?:\benviron(?:\.get\(|\[)|\b(?:getenv|Getenv|LookupEnv)\(|\bENV(?:\[|\.fetch\())\s*["']([A-Za-z_]\w*)["']/g,
  /\$[Ee][Nn][Vv]:([A-Za-z_]\w*)/g,
];
const WORKFLOW_SECRET = /\bsecrets\.([A-Za-z_]\w*)\s*\}\}/g;
const SHELL = /\$(\{?)([A-Z_][A-Z0-9_]*)/g;
const MAKE_NAME = /\$[({]([A-Za-z_]\w{0,200})[)}:]/g;
// The whole environment through a command (#1584): bare `env` where a command starts (after a separator, a keyword,
// a `{ …; }` group, a case arm's `)`, an assignment, a backtick, Make's `$(shell` or a recipe's `@`/`+`/`-`, Docker's
// RUN/CMD/ENTRYPOINT or YAML's run:/script:/command:; `${env}` is a variable), ended by a separator, a redirect or a
// comment; `export -p`, or a child call whose argument list is only `env`. `env NAME=value cmd`, `env -i cmd` and
// `#!/usr/bin/env node` are not dumps. Every repeat is bounded or fails at once, so a long line reads in linear time.
const ENV_DUMP = /(?:^|[|;&(`!]|(?<!\$)\{|(?<!\$\([^()\n]{0,200})\)|(?<![^\s;&|(`])\w{1,64}=[^\s;&|]{0,256}[ \t]|\b(?:if|elif|then|else|do|while|until|time|shell)\b|\b(?:run|script|command):|\b(?:RUN|CMD|ENTRYPOINT)\b|^[ \t]*[-@+]{1,3})[ \t]*env[ \t]*(?=$|[|<>;&)`}]|(?<=[ \t])(?:\d{1,2}[<>]|#))/gm;
const EXPORT_ALL = /(?<![\w$.-])export[ \t]+-p(?![\w-])/g;
const CHILD_DUMP = /\(\s*\[\s*(["'`])env\1\s*\]\s*[,)]/g;
// Rust: a named read, as getenv is, and the whole environment.
const RUST_NAME = /\b(?:env\s*::\s*var(?:_os)?\s*\(|(?:option_)?env!\s*[([{])\s*"([A-Za-z_]\w*)"/g;
const RUST_ALL = /\benv\s*::\s*vars(?:_os)?\s*\(/g;
const ENV_FILE = /(?<![\w$?.\])])\.env(?:rc\b|((?:\.[\w-]+)*)(?![\w(-]))/g;
// Credential files, token stores, keychains: what an allow-line names, then what shows it.
const PLACES = [
  [".env", /["'`]dotenv(?:\/config)?["'`]|\bloadEnvFile\(|--env-file\b|\bload_dotenv\b/g],
  ["~/.ssh", /(?<![\w$?\])])\.ssh(?![\w-])|\bid_(?:rsa|ed25519|ecdsa|dsa)\b/g],
  ["~/.aws", /(?<![\w$?\])])\.aws(?![\w-])/g],
  ["~/.config/gh", /\.config(?:\/|["'`]\s*,\s*["'`])gh(?![\w-])/g],
  ["~/.config/gcloud", /\.config(?:\/|["'`]\s*,\s*["'`])gcloud(?![\w-])/g],
  [".npmrc", /(?<![\w$?\])])\.npmrc\b/g],
  [".netrc", /(?<![\w$?\])])[._]netrc\b/g],
  [".pypirc", /(?<![\w$?\])])\.pypirc\b/g],
  [".git-credentials", /\.git-credentials\b/g],
  ["~/.docker/config.json", /\.docker(?:\/|["'`]\s*,\s*["'`])config\.json/g],
  ["~/.kube", /(?<![\w$?\])])\.kube(?:\/|["'`])/g],
  ["~/.gnupg", /(?<![\w$?\])])\.gnupg\b/g],
  ["~/.azure", /(?<![\w$?\])])\.azure(?:\/|["'`])/g],
  ["agent token store", /\.codex(?:\/|["'`]\s*,\s*["'`])auth\.json|\.credentials\.json|\.wrangler(?:\/|["'`]\s*,\s*["'`])config/g],
  ["keychain", /Library\/Keychains|\b(?:find|dump)-(?:generic-password|internet-password|keychain)\b|\bsecret-tool\b|\bkeytar\b|gnome-keyring|\bCredRead[AW]?\b/g],
  ["gh auth token", /\bgh(?:\s+|["'`]\s*,\s*\[\s*["'`])auth(?:\s+|["'`]\s*,\s*["'`])token\b|--show-token\b/g],
  ["process environ", /\/proc\/(?:self|\d+)\/environ\b/g],
];
const SECRET_API = /\b(getSecretValue|GetSecretValue(?:Command)?|SecretsManager(?:Client)?|SecretManagerServiceClient|accessSecretVersion|SecretClient|get_secret_value|vault\s+(?:kv\s+get|read)|wrangler\s+secret|gh\s+secret|actions\/secrets|toJSON\(\s*secrets|printenv|os\.Environ|os\.environ(?!\s*(?:\[|\.get\()))(?![\w])/g;

// A regex literal is bounded, so a long run of unclosed `/[` can't make the read take quadratic time.
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|\/(?![/*])(?:\[(?:[^\]\\\n]|\\.){0,200}\]|[^/\\\n[]|\\.){1,300}\/|[\s\S]/y;
const TEMPLATE = /(?:[^`\\$]|\\[\s\S]|\$(?!\{))*(`|\$\{)?/y;
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+*%~^-]|\b(?:return|typeof|case))\s*$/;

/** The text, same length, with comments blanked, and with `strings` the insides of strings and regexes too. */
export function blank(text, strings) {
  const out = text.split("");
  const erase = (from, to) => {
    for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " ";
  };
  const open = []; // Brace depth inside each `${`.
  const template = (from) => {
    TEMPLATE.lastIndex = from;
    const [all, end = ""] = TEMPLATE.exec(text);
    if (strings) erase(from, from + all.length - end.length);
    if (end === "${") open.push(0);
    return from + all.length;
  };
  for (let at = 0; at < text.length;) {
    TOKEN.lastIndex = at;
    let [token] = TOKEN.exec(text);
    const regex = token.length > 1 && token[0] === "/" && token[1] !== "/" && token[1] !== "*";
    if (regex && !BEFORE_REGEX.test(text.slice(Math.max(0, at - 12), at))) token = "/";
    const next = at + token.length;
    if (token.length > 1) {
      if (token.startsWith("//") || token.startsWith("/*")) erase(at, next);
      else if (strings) erase(at + 1, next - 1);
    }
    at = next;
    if (token === "`") at = template(at);
    else if (open.length && token === "{") open[open.length - 1]++;
    else if (open.length && token === "}") {
      if (open.at(-1)) open[open.length - 1]--;
      else {
        open.pop();
        at = template(at);
      }
    }
  }
  return out.join("");
}

/** For each position, where its innermost open bracket is, or -1. */
function brackets(code) {
  const inside = new Int32Array(code.length).fill(-1);
  const open = [];
  for (let i = 0; i < code.length; i++) {
    inside[i] = open.at(-1) ?? -1;
    if ("([{".includes(code[i])) open.push(i);
    else if (")]}".includes(code[i])) open.pop();
  }
  return inside;
}

export const tail = (code, end) => code.slice(Math.max(0, end - 200), end);

/** True only when the whole environment at [at, end) is the `env` of a call `children` lists, or spread into one.
 * A name the pull request binds itself (`rebound`) gets no exemption. */
function childEnv(code, inside, at, end, rebound, children) {
  if (!/^\s*[,}]/.test(code.slice(end, end + 200))) return false;
  let value = at;
  if (/\.\.\.\s*$/.test(tail(code, at))) value = inside[at];
  const options = value < 0 ? -1 : inside[value];
  if (options < 0 || !ENV_KEY.test(tail(code, value)) || code[options] !== "{") return false;
  const call = inside[options];
  if (code[call] !== "(" || !/[(,]\s*$/.test(tail(code, options))) return false;
  const [, space, callee] = /(?:(?<![\w$.])([\w$]+)\s*\??\.\s*|(?<![\w$.]\s*))([\w$]+)\s*$/.exec(tail(code, call)) ?? [];
  if (!callee || rebound(callee) || (space && rebound(space))) return false;
  return space ? children.spaces.has(space) && CHILD_CALLS.has(callee) : children.names.has(callee);
}

/** True when the `{…}` around `at` is a destructuring pattern: its closing brace is followed by `=`. */
function pattern(code, inside, at) {
  const open = inside[at];
  for (let i = at; i < Math.min(code.length, at + 1000); i++) if (code[i] === "}" && inside[i] === open) return /^\s*=(?![=>])/.test(code.slice(i + 1, i + 40));
  return true;
}

/** The names a `{ A, B: b } =` before `process.env` reads, with where each is; null when it can't be listed. */
function destructured(code, at) {
  const from = Math.max(0, at - 400);
  const list = /\{([^{}]*)\}\s*=\s*$/.exec(code.slice(from, at));
  if (!list) return null;
  let offset = from + list.index + 1;
  const names = [];
  for (const part of list[1].split(",")) {
    const name = /^\s*([A-Za-z_]\w*)\s*(?=[:=]|$)/.exec(part)?.[1];
    if (name) names.push({ name, from: offset + part.indexOf(name) });
    else if (part.trim()) return null;
    offset += part.length + 1;
  }
  return names;
}

/** Every secret read in one piece of source: { from, to, thing, name?, write? }. `name` marks an environment name,
 * which counts only when sensitive or new to main. */
function reads(text, path, rebound = () => false, children = childImports("")) {
  const cLike = C_LIKE.test(path);
  const code = cLike ? blank(text, true) : text;
  const inside = brackets(code);
  const found = [];
  const add = (m, thing, more) => found.push({ from: m.index, to: m.index + m[0].length - 1, thing, ...more });
  const named = (from, to, name) => {
    const write = /^\s*=(?![=>])/.test(text.slice(to + 1, to + 40)) || /\bdelete\s+(?:[\w$]+\??\.)*$/.test(tail(text, from));
    found.push({ from, to, thing: name.slice(0, 100), name, write });
  };
  for (const m of text.matchAll(ENV_OBJECT)) {
    const end = m.index + m[0].length;
    const member = MEMBER.exec(text.slice(end, end + 200));
    const list = member ? null : destructured(code, m.index);
    if (member) named(m.index, end + member[0].length - 1, member[1] ?? member[2] ?? member[3]);
    else if (list) for (const { name, from } of list) named(from, end - 1, name);
    else if (!childEnv(code, inside, m.index, end, rebound, children)) add(m, "process.env");
  }
  for (const m of text.matchAll(ENV_TAKEN)) add(m, "process.env");
  for (const m of text.matchAll(PROCESS_TAKEN)) add(m, "process.env");
  for (const m of cLike ? code.matchAll(PROCESS_VALUE) : []) {
    const before = tail(code, m.index);
    // A member `x.process` or a key `{ process: … }` is not node's process; `globalThis.process` is.
    if (/\.\s*$/.test(before) && !/(?<![\w$])(?:globalThis|global|window|self)\s*\??\.\s*$/.test(before)) continue;
    if (/[{,]\s*$/.test(before) && /^\s*:/.test(code.slice(m.index + 7, m.index + 200)) && !pattern(code, inside, m.index)) continue;
    // MDX prose is not code: only its import and export lines and its `{…}` expressions are.
    if (MDX.test(path) && inside[m.index] < 0 && !/^\s*(?:import|export)\b/.test(code.slice(code.lastIndexOf("\n", m.index) + 1))) continue;
    add(m, "process.env");
  }
  for (const pattern of NAMES) for (const m of text.matchAll(pattern)) named(m.index, m.index + m[0].length - 1, m[1]);
  for (const m of text.matchAll(WORKFLOW_SECRET)) add(m, m[1].slice(0, 100));
  for (const m of text.matchAll(SHELL)) {
    // A template's `${NAME}` is JavaScript's own variable, not the shell's.
    if (SENSITIVE.test(m[2]) && !(cLike && m[1] && code[m.index] === "$")) add(m, m[2].slice(0, 100));
  }
  for (const m of text.matchAll(ENV_FILE)) {
    // `process` then `.env` on the next line is the environment object, read above.
    if (/(?:\bprocess|\bimport\.meta|\bBun|\bDeno)\??[ \t]*\n\s*$/.test(tail(text, m.index))) continue;
    const thing = m[0] === ".envrc" ? m[0] : `.env${m[1]}`;
    if (!/\.(?:example|sample|template)$/.test(thing)) add(m, thing.slice(0, 100));
  }
  // In a shell file `$(NAME)` runs a command, so only Make reads it; any Make variable that isn't sensitive is left out.
  for (const m of MAKE.test(path) ? text.matchAll(MAKE_NAME) : []) if (SENSITIVE.test(m[1])) add(m, m[1].slice(0, 100));
  if (SHELLISH.test(path)) for (const [pattern, thing] of [[ENV_DUMP, "env"], [EXPORT_ALL, "export -p"]]) for (const m of text.matchAll(pattern)) add(m, thing);
  for (const m of text.matchAll(CHILD_DUMP)) add(m, "env");
  if (/\.rs$/i.test(path)) {
    for (const m of text.matchAll(RUST_NAME)) named(m.index, m.index + m[0].length - 1, m[1]);
    for (const m of text.matchAll(RUST_ALL)) add(m, "env::vars");
  }
  for (const [thing, pattern] of PLACES) for (const m of text.matchAll(pattern)) add(m, thing);
  for (const m of text.matchAll(SECRET_API)) add(m, m[1].replace(/\s+/g, " ").replace(/\(\s*/, "("));
  return found;
}

/** A patch's hunks as the new file shows them: { start, text, added }, `added` the indexes of the added lines. With
 * `side` "-", as the old file shows them, `added` the removed lines. */
export function hunks(patch, side = "+") {
  const all = [];
  for (const line of patch.split("\n")) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (header) all.push({ start: Number(header[side === "+" ? 2 : 1]), lines: [], added: new Set() });
    else if (all.length && (line[0] === side || line[0] === " ")) {
      const hunk = all.at(-1);
      if (line[0] === side) hunk.added.add(hunk.lines.length);
      hunk.lines.push(line.slice(1));
    }
  }
  return all.map(({ start, lines, added }) => ({ start, added, text: lines.join("\n") }));
}

/** For a hunk's text: given a span [from, to], the index of its first line in `added`, or -1. */
export function locate(text, added) {
  const breaks = [...text.matchAll(/\n/g)].map((m) => m.index);
  const lineOf = (index) => {
    let low = 0, high = breaks.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (breaks[mid] < index) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  // The first added line at or after each line, so a span is answered at once, not walked line by line (#1470).
  const next = new Int32Array(breaks.length + 2).fill(-1);
  for (let line = breaks.length; line >= 0; line--) next[line] = added.has(line) ? line : next[line + 1];
  return (from, to) => {
    const at = next[lineOf(from)];
    return at >= 0 && at <= lineOf(to) ? at : -1; // Only added lines count; the context shows the structure.
  };
}

/** A path as printed: no character that could start a new line or hide text in the gate's output. */
export const printable = (path) => path.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");

/** Every finding in the API's file list, as { file, line, thing }: `thing` is what an allow-line must name. `known` gives
 * the env names main reads; it is called only when one decides a finding. */
export function findings(files, known) {
  let old;
  const found = new Map();
  const read = files.filter(({ filename, patch }) => typeof patch === "string" && !PROSE.test(filename) && !IGNORE_FILE.test(filename));
  const parts = read.map(({ patch }) => hunks(patch));
  const blanked = read.map(({ filename }, i) => parts[i].map(({ text }) => (C_LIKE.test(filename) ? blank(text, false) : text)));
  // Every added line of the pull request, in any file, comments blanked and real child imports taken out.
  const addedText = parts.flatMap((hunk, i) => hunk.flatMap(({ added }, j) => blanked[i][j].split("\n").filter((_, k) => added.has(k))))
    .join("\n").replace(CHILD_NAMES, " ").replace(CHILD_SPACE, " ");
  const bound = new Map();
  const rebound = (name) => {
    if (!bound.has(name)) bound.set(name, binding(name).test(addedText));
    return bound.get(name);
  };
  for (const [index, { filename }] of read.entries()) {
    const file = printable(filename);
    const children = C_LIKE.test(filename) ? childImports(blanked[index].join("\n"), parts[index].map(({ text }) => blank(text, true)).join("\n")) : childImports("");
    for (const { start, text, added } of parts[index]) {
      const first = locate(text, added);
      for (const { from, to, thing, name } of reads(text, filename, rebound, children)) {
        const at = first(from, to);
        if (at < 0) continue;
        if (name && !SENSITIVE.test(name) && (old ??= known()).has(name)) continue;
        found.set(JSON.stringify([file, start + at, thing]), { file, line: start + at, thing });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** The env names main reads at the pull request's merge base, from this checkout. Throws when it can't be read. */
export function baseNames(base, head) {
  const from = localMergeBase(base, head);
  if (!from) throw new Error("the merge base can't be read from this checkout, so no env name can be shown to be old");
  const local = (args) => git(args, { cwd: checkoutRoot(), env: LOCAL_ONLY });
  let listed = "";
  try {
    listed = local(["grep", "-z", "-l", "-I", "-i", "-e", "env", from]);
  } catch (error) {
    if (error.status !== 1) throw error; // 1 is no match.
  }
  const names = new Set();
  for (const entry of listed.split("\0")) {
    const path = entry.slice(entry.indexOf(":") + 1);
    if (!CODE.test(path) || NOT_BASE.test(path)) continue;
    const source = local(["cat-file", "blob", `${from}:${path}`]);
    // A name in a comment, or only written, is not read.
    const text = C_LIKE.test(path) ? blank(source, false) : source.replace(/^[ \t]*#.*$/gm, "");
    for (const { name, write } of reads(text, path)) if (name && !write) names.add(name);
  }
  return names;
}

// The end of a code span: the next run of exactly as many backticks on the same line, or -1.
function spanEnd(text, from, length) {
  const runs = /`+/g;
  runs.lastIndex = from;
  for (let run = runs.exec(text); run; run = runs.exec(text)) if (run[0].length === length) return runs.lastIndex;
  return -1;
}

// The characters the scan passes outside a code span (#1925): none starts a GitHub inline construct that can use up a
// backtick before code spans are read. Letters and digits, space and tab, and `. , ; ? ' " ( ) - _ /`: emphasis with
// `_` is resolved after code spans, quotes and parentheses mean something only after a `[`, and `-` and `.` start
// only block markers. Anything else, every control and every non-ASCII character too, ends the scan.
const SAFE = /^[A-Za-z0-9 \t.,;?'"()\-_/]$/;

/** One line outside any fence: where the scan stops, or -1 when every character is in a code span matched on this line
 * or is safe. It stops at a backtick run with no closer of the same length on the line (it may pair across lines), at
 * `www.` (a GFM autolink), at a `:` with anything but a space, a tab or the line's end after it (an autolink scheme), and
 * at any other character outside the safe set. */
function markupAt(text) {
  for (let i = 0; i < text.length; ) {
    if (text[i] === "`") {
      let length = 1;
      while (text[i + length] === "`") length += 1;
      const end = spanEnd(text, i + length, length);
      if (end < 0) return i;
      i = end;
    } else if (/^www\./i.test(text.slice(i, i + 4))) return i;
    else if (text[i] === ":" ? !/^[ \t]?$/.test(text[i + 1] ?? "") : !SAFE.test(text[i])) return i;
    else i += 1;
  }
  return -1;
}

/** How far into the body every `<!--` is surely code: in a code span on one line, or in a fence that opens at the start
 * of a line and closes as GitHub closes it. It stops where `markupAt` stops, at a fence it can't line up with GitHub's,
 * and at a lone carriage return: past that point GitHub may read markup or code it doesn't, so every `<!--` from there on
 * hides what follows, as before #1925. */
function codeUntil(body) {
  if (/\r(?!\n)/.test(body)) return 0;
  let at = 0;
  let fence = null;
  for (const line of body.split("\n")) {
    const text = line.replace(/\r$/, "");
    const open = /^(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(text);
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text);
      if (close?.[1].startsWith(fence)) fence = null;
    } else if (open) fence = open[1] ?? open[2];
    else if (/```|~~~/.test(text)) return at;
    else {
      const markup = markupAt(text);
      if (markup >= 0) return at + markup;
    }
    at += line.length + 1;
  }
  return body.length;
}

/** The exact `Allows: <family> <thing>` lines of an issue body, `secret` by default. A line in a code fence or an HTML
 * comment is an example, or hidden from the person who reads the issue, so it allows nothing. A `<!--` that is surely
 * code doesn't start a comment (#1925); any other hides to the next `-->` or the end. */
export function allowLines(body, family = "secret") {
  const text = body ?? "";
  const code = codeUntil(text);
  const shown = text.slice(0, code) + text.slice(code).replace(/<!--[\s\S]*?(?:-->|$)/g, (hidden) => (hidden.includes("\n") ? "<!\n>" : "<!>"));
  const allows = new Set();
  let fence = null;
  for (const line of shown.split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark?.[1].startsWith(fence) && !mark[2].trim()) fence = null;
    } else if (mark) fence = mark[1];
    else {
      const [, named, thing] = /^Allows: (secret|encoded|ci|host) (\S(?:.*\S)?)[ \t]*$/.exec(line) ?? [];
      if (named === family) allows.add(thing);
    }
  }
  return allows;
}

/** The closing issue's allow-lines for each family, from its body alone and only when trust.mjs's rules accept it.
 * Null when the number names no issue. Comments are never read. Throws when GitHub can't give it. */
function issueAllows(repo, number, gh) {
  let record;
  try {
    record = JSON.parse(gh(`repos/${repo}/issues/${number}`));
  } catch (error) {
    if (/\(HTTP 404\)\s*$/.test(String(error.stderr ?? "").trim())) return null;
    throw error;
  }
  if (record.number !== Number(number) || record.pull_request) return null;
  // The owner alone first. Where GraphQL was refused, no approved login is read at all (#1691); else main's check.
  const owner = { owner: repositoryOwner(JSON.parse(gh(`repos/${repo}`))), accounts: [] };
  const proved = verifiedText(record, owner, repo) || (!refusedFor(record, repo) && verifiedText(record, repoTrust(repo, gh, checkoutRoot())));
  const body = proved ? record.body : "";
  return Object.fromEntries(["secret", "encoded", "ci", "host"].map((family) => [family, allowLines(body, family)]));
}

/**
 * The check pr-rules.mjs runs on the files it read: { problems, allowed, risky }. `problems` fail the pull request,
 * `allowed` are the lines for the `Checks:` evidence, `risky` names each finding. `closes` is the issue number from the
 * trusted description. Throws when the merge base or the issue can't be read. An unreadable diff is already failed by
 * pr-rules.mjs's patch rule (#1480) and pr-size.mjs's NUL rule.
 */
export function exfil({ repo, files, base, head, closes, gh }) {
  const problems = [];
  const secrets = findings(files, () => baseNames(base, head)).map((f) => ({ ...f, family: "secret", allow: f.thing }));
  const all = [...secrets, ...guarded(files), ...hostFindings(files, base, head)];
  let allows = {};
  if (all.length && closes) {
    const read = issueAllows(repo, closes, gh);
    if (read) allows = read;
    else problems.push(`The closing issue #${closes} can't be read as an issue, so nothing can be allowed.`);
  }
  const allowed = new Set();
  const where = (f) => (f.line ? `${f.file}:${f.line}` : f.file);
  for (const f of all) {
    const named = f.family === "host" ? [...(allows.host ?? [])].some((name) => covers(name, f.host, f.dynamic)) : allows[f.family]?.has(f.allow);
    if (named) allowed.add(`allowed ${where(f)} ${f.family} by issue #${closes}`);
    else problems.push(`${where(f)}: ${f.family}: ${f.thing}`);
  }
  return { problems, allowed: [...allowed], risky: all.map((f) => `${where(f)} ${f.family}`) };
}
