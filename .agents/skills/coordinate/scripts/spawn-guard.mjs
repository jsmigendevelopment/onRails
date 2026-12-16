#!/usr/bin/env node
// PreToolUse hook (#1350): while ONRAILS_BUILDER=1, a builder may not start another agent run or any sub-agent.
// Without the flag it allows everything. With the flag it fails closed: a command it can't read is refused.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const REASON = "blocked builder-spawn: builders don't start builders or sub-agents (ONRAILS_BUILDER=1).";
// Tools that start another agent or hand it work. Compared in lower case; the matcher in both hook files is `*`.
export const SUBAGENT_TOOLS = new Set(["task", "agent", "workflow", "skill", "sendmessage", "spawn_agent", "subagent", "sub-agent"]);
const SESSION_TOOLS = /^mcp__.*__(create_session|send_message|create_trigger|fire_trigger)$/i;
const SPAWN = new Set(["claude", "codex", "claude-code"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish", "csh", "tcsh"]);
const WRAPPERS = new Set(["env", "command", "exec", "builtin", "nohup", "time", "timeout", "sudo", "doas", "nice", "ionice",
  "setsid", "stdbuf", "xargs", "unbuffer", "watch", "script", "su", "runuser", "flock", "taskset", "chroot", "parallel", "busybox",
  "tmux", "screen", "strace", "ltrace", "unshare", "nsenter", "firejail", "bwrap", "systemd-run"]);
const RUNTIMES = new Set(["node", "bun", "deno"]);
const AGENT_PACKAGE_PATH = /@anthropic-ai\/claude-code|@openai\/codex/i;
const FIND_EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
const FETCHERS = new Set(["npx", "pnpx", "bunx"]);
const PACKAGE_TOOLS = new Set(["npm", "pnpm", "yarn", "bun"]);
const EVALUATORS = new Set(["node", "deno", "bun", "python", "python3", "ruby", "perl", "php"]);
const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}"]);
const VERBS = new Set(["build", "coordinate"]);
const MAX_DEPTH = 8;

class Refuse extends Error {}
const fail = (why) => { throw new Refuse(why); };

// The text of a `$(...)` or backtick substitution starting at src[i], and where it ends; null when there is none.
function substitution(src, i) {
  if (src[i] === "`") {
    let j = i + 1;
    while (j < src.length && src[j] !== "`") j += src[j] === "\\" ? 2 : 1;
    if (j >= src.length) fail("unterminated backtick");
    return [src.slice(i + 1, j), j + 1];
  }
  if (src[i] !== "$" || src[i + 1] !== "(") return null;
  let depth = 1;
  let j = i + 2;
  while (j < src.length && depth) {
    const ch = src[j];
    if (ch === "\\") j++;
    else if (ch === "'" || ch === '"') {
      j = src.indexOf(ch, j + 1);
      if (j < 0) fail("unterminated quote");
    } else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    j++;
  }
  if (depth) fail("unterminated substitution");
  return [src.slice(i + 2, j - 1), j];
}

// A heredoc body without a quoted delimiter still runs its substitutions.
function bodySubstitutions(body, depth) {
  for (let k = 0; k < body.length;) {
    if (body[k] === "\\") { k += 2; continue; }
    const found = substitution(body, k);
    if (found) { scan(found[0], depth + 1); k = found[1]; } else k++;
  }
}

const REDIRECT = /^(<<<|<<-|<<|>>|>&|<&|>\||<>|<|>)/;
const NAME_CHAR = /[\w{@*#?!$-]/;

// Splits a command into segments of words. A word is { text, dyn }: dyn when its value is not known from the text.
function lex(src, depth) {
  const segments = [[]];
  const bodies = [];
  let word = null;
  let skip = false;
  let heredoc = null;
  const add = (text, quoted = false) => {
    word ??= { text: "", dyn: false, sub: false, quoted: false, brace: false };
    word.text += text;
    word.quoted ||= quoted;
  };
  const flush = () => {
    if (!word) return;
    const done = word;
    word = null;
    if (done.brace && done.text !== "{" && done.text !== "}") done.dyn = true;
    if (heredoc) { bodies.push({ delim: done.text, raw: done.quoted, strip: heredoc.strip }); heredoc = null; }
    else if (skip) skip = false;
    else segments.at(-1).push(done);
  };
  const cut = () => { flush(); skip = false; if (segments.at(-1).length) segments.push([]); };
  const dynamic = (sub = false) => { add(""); word.dyn = true; word.sub ||= sub; }; // sub: a $(...) or backtick value
  const quoted = (i) => { // the inside of a "..." that starts after i; returns where it ends
    add("", true);
    for (let k = i; k < src.length; k++) {
      const ch = src[k];
      const found = substitution(src, k);
      if (ch === '"') return k + 1;
      if (ch === "\\") add(src[++k] ?? "", true);
      else if (found) { scan(found[0], depth + 1); dynamic(true); k = found[1] - 1; }
      else { if (ch === "$" && NAME_CHAR.test(src[k + 1] ?? "")) dynamic(); add(ch, true); }
    }
    return fail("unterminated quote");
  };
  for (let i = 0; i < src.length;) {
    const c = src[i];
    const found = substitution(src, i);
    if (c === "\\") { if (src[i + 1] !== "\n") add(src[i + 1] ?? "", true); i += 2; }
    else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end < 0) fail("unterminated quote");
      add(src.slice(i + 1, end), true);
      i = end + 1;
    } else if (c === '"') i = quoted(i + 1);
    else if (c === "$" && src[i + 1] === '"') i = quoted(i + 2);
    else if (c === "$" && src[i + 1] === "'") {
      let end = i + 2;
      while (end < src.length && src[end] !== "'") end += src[end] === "\\" ? 2 : 1;
      if (end >= src.length) fail("unterminated quote");
      const text = src.slice(i + 2, end);
      add(text, true);
      if (text.includes("\\")) word.dyn = true;
      i = end + 1;
    } else if (found) { scan(found[0], depth + 1); dynamic(true); i = found[1]; }
    else if (c === "$") { if (NAME_CHAR.test(src[i + 1] ?? "")) dynamic(); add(c); i++; }
    else if (c === " " || c === "\t" || c === "\r") { flush(); i++; }
    else if (c === "\n") {
      cut();
      i++;
      for (const { delim, raw, strip } of bodies.splice(0)) {
        const lines = [];
        while (i < src.length) {
          const end = src.indexOf("\n", i) < 0 ? src.length : src.indexOf("\n", i);
          const line = src.slice(i, end);
          i = end + 1;
          if ((strip ? line.replace(/^\t+/, "") : line) === delim) break;
          lines.push(line);
        }
        if (!raw) bodySubstitutions(lines.join("\n"), depth);
      }
    } else if (c === ";" || c === "(" || c === ")" || c === "|") { cut(); i++; }
    else if (c === "&") {
      if (src[i + 1] === ">") { cut(); skip = true; i += src[i + 2] === ">" ? 3 : 2; } else { cut(); i++; }
    } else if (c === "<" || c === ">") {
      if (word && !word.quoted && /^\d+$/.test(word.text)) word = null; // `2>file`: the 2 is a descriptor
      flush();
      const op = REDIRECT.exec(src.slice(i))[0];
      if (op === "<<" || op === "<<-") heredoc = { strip: op === "<<-" }; else skip = true;
      i += op.length;
    } else if (c === "#" && !word) { while (i < src.length && src[i] !== "\n") i++; }
    else {
      if (c === "*" || c === "?" || c === "[") dynamic();
      if (c === "{") { add(c); word.brace = true; } else add(c);
      i++;
    }
  }
  flush();
  return segments;
}

const baseName = (text) => text.split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
// `onrails@latest` and `@scope/pkg@1` reduce to the package's own name.
const packageName = (text) => baseName(text).replace(/(?<=.)@[^@]*$/, "");
const isOption = (word) => word.text.startsWith("-");
// A verb that runs agents, or `--start` on any verb (`onrails init --start` starts the loop).
const isRunVerb = (word) => VERBS.has(word.text) || /^--start(=|$)/.test(word.text);
const verbAfterOnrails = (rest) => {
  const at = rest.findIndex((word) => /^onrails(\.m?js)?$/.test(packageName(word.text)));
  return at >= 0 && rest.slice(at + 1).some(isRunVerb);
};

function checkShell(rest, depth) {
  const operands = rest.filter((word) => !isOption(word));
  const runsString = rest.some((word) => /^-[a-zA-Z]*c/.test(word.text));
  if (!operands.length) fail("a shell that reads its commands from input");
  if (runsString) for (const word of operands) scan(word.text, depth + 1);
}

function checkWrapper(rest, depth) {
  for (const word of rest) {
    if (word.dyn && !/^[A-Za-z_]\w*=/.test(word.text)) fail("a wrapped command it can't read");
    if (SPAWN.has(packageName(word.text))) fail("an agent run");
    if (/\s/.test(word.text)) scan(word.text, depth + 1);
  }
}

// `procs.mjs start ... -- <command>` runs the command in the background: scan it like a wrapper's tail.
function checkProcs(rest, depth) {
  const at = rest.findIndex((word) => word.text === "--");
  if (rest.some((word) => word.text === "start") && at >= 0) checkWrapper(rest.slice(at + 1), depth);
}

function checkRuntime(rest, depth) {
  const operands = rest.filter((word) => !isOption(word));
  // The first two operands, so `deno run $(...)` and `bun run $(...)` count as well as `node $(...)`.
  if (operands.slice(0, 2).some((word) => word.sub)) fail("a script path it can't read");
  if (rest.some((word) => AGENT_PACKAGE_PATH.test(word.text))) fail("an agent package run directly");
  if (/^procs(\.m?js)?$/.test(baseName(operands[0]?.text ?? ""))) checkProcs(rest, depth);
}

// A git alias or config value that starts with `!` is a shell command; `-c key=value` can name a program too.
function checkGit(rest, depth) {
  rest.forEach((word, i) => {
    const configured = word.text === "-c" ? (rest[i + 1]?.text ?? "").replace(/^[^=]*=/, "") : "";
    const shell = /(?:^|=)!(.+)$/s.exec(word.text)?.[1];
    for (const text of [configured, shell]) if (text) scan(text, depth + 1);
  });
}

// Where the program starts: past keywords, assignments, `time -p --` and `coproc [NAME]`.
function programAt(words) {
  let i = 0;
  while (i < words.length) {
    const text = words[i].text;
    if (text === "time") {
      i++;
      while (["-p", "--"].includes(words[i]?.text)) i++;
    } else if (text === "coproc") {
      i += words[i + 2]?.text === "{" ? 2 : 1; // `coproc NAME { ...; }`: NAME comes before the brace
    } else if (KEYWORDS.has(text) || /^[A-Za-z_]\w*\+?=/.test(text)) i++;
    else break;
  }
  return i;
}

// `trap 'cmd' SIGNAL` runs its string later, like eval; every operand is read, a computed one is refused.
function checkTrap(rest, depth) {
  for (const word of rest.filter((operand) => !isOption(operand))) {
    if (word.dyn) fail("a trap command it can't read");
    scan(word.text, depth + 1);
  }
}

function analyse(words, depth) {
  const i = programAt(words);
  if (i >= words.length) return;
  if (words[i].dyn) fail("a program name it can't read");
  const name = baseName(words[i].text);
  const rest = words.slice(i + 1);
  if (SPAWN.has(name)) fail("an agent run");
  if (name === "eval") fail("eval");
  if (name === "trap") checkTrap(rest, depth);
  if (name === "onrails" && rest.some(isRunVerb)) fail("an onrails run");
  if (SHELLS.has(name)) checkShell(rest, depth);
  if (WRAPPERS.has(name)) checkWrapper(rest, depth);
  if (name === "git") checkGit(rest, depth);
  if (RUNTIMES.has(name)) checkRuntime(rest, depth);
  if (/^procs(\.m?js)?$/.test(name)) checkProcs(rest, depth);
  rest.forEach((word, i) => { if (name === "find" && FIND_EXEC.has(word.text)) checkWrapper(rest.slice(i + 1), depth); });
  const fetches = FETCHERS.has(name) || (PACKAGE_TOOLS.has(name) && rest.some((word) => ["exec", "dlx", "x"].includes(word.text)));
  if (fetches && rest.some((word) => SPAWN.has(packageName(word.text)))) fail("an agent run");
  const runsOnrails = fetches || RUNTIMES.has(name);
  if (runsOnrails && verbAfterOnrails(rest)) fail("an onrails run");
  if (EVALUATORS.has(name)) {
    const at = rest.findIndex((word) => /^(-[a-zA-Z]*[ecpE]|--eval|--print)$/.test(word.text));
    if (at >= 0 && /\b(claude|codex)\b/.test(rest[at + 1]?.text ?? "")) fail("an agent run in a one-liner");
  }
}

function scan(src, depth) {
  if (depth > MAX_DEPTH) fail("too deeply nested");
  for (const words of lex(src, depth)) analyse(words, depth);
}

// CTO ruling: fail-closed token match. `claude` or `codex` (any case, optional .exe/.cmd/.bat/.ps1) as a word.
// Before it: the start, whitespace or ; & | ( ` $ ' " = / \. After it: whitespace, a quote, ; & | ) ` or the end.
// `.claude/`, `codex-work/`, `@openai/codex/x` and `claude-code` don't match: a letter, `-`, `.` or `/` follows.
const AGENT_TOKEN = /(?:^|[\s;&|(`$'"=/\\])(?:claude|codex)(?:\.(?:exe|cmd|bat|ps1))?(?=$|[\s'";&|)`])/i;
const MAX_WALK = 40;
// Tools that only read, search or write text and can't run it: the token match skips them (case-insensitive).
const INERT_TOOLS = new Set(["read", "write", "edit", "multiedit", "notebookedit", "glob", "grep", "todowrite"]);

// The path of the first string, or object key, in `value` that holds the token; null when none does.
function findToken(value, path, depth = 0) {
  if (typeof value === "string") return AGENT_TOKEN.test(value) ? path : null;
  if (depth > MAX_WALK) return path; // too deep to read: fail closed
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const found = findToken(item, `${path}[${i}]`, depth + 1);
      if (found) return found;
    }
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (AGENT_TOKEN.test(key)) return `${path} key`;
      const found = findToken(item, `${path}.${key}`, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** The refusal reason for a hook input, or null when the call may go on. `env` is the process environment. */
export function verdict(input, env) {
  if (env.ONRAILS_BUILDER !== "1") return null;
  let data;
  try {
    data = JSON.parse(input);
  } catch {
    return REASON;
  }
  const tool = typeof data?.tool_name === "string" ? data.tool_name.toLowerCase() : null;
  if (tool === null || SUBAGENT_TOOLS.has(tool) || SESSION_TOOLS.test(tool)) return REASON;
  // Every tool is scanned, unknown names included, except the few that can't run anything.
  const field = INERT_TOOLS.has(tool) ? null : findToken(data?.tool_input, "tool_input");
  // The field path can hold any key name: keep it to one short printable line.
  if (field) return `${REASON.slice(0, -1)}: claude or codex named in ${field.replace(/[^\x20-\x7e]/g, "?").slice(0, 80)}.`;
  // Any tool that carries a shell command (Bash, Monitor, PowerShell, ...) is read, whatever its name.
  const commands = [];
  for (const key of ["command", "cmd"]) {
    const value = data.tool_input?.[key];
    if (typeof value === "string") commands.push(value);
    else if (Array.isArray(value) && value.every((part) => typeof part === "string")) commands.push(value.join(" "));
    else if (value !== undefined && tool === "bash") return REASON; // Bash with a command it can't read
  }
  if (tool === "bash" && !commands.length) return REASON;
  try {
    for (const command of commands) scan(command, 0);
  } catch {
    return REASON; // a Refuse, or anything the reader could not handle: fail closed
  }
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let input = "";
  // Not read at all without the flag, so an ordinary session can never be held up or refused here.
  if (process.env.ONRAILS_BUILDER === "1") {
    try {
      input = readFileSync(0, "utf8");
    } catch {
      input = "";
    }
  }
  const reason = verdict(input, process.env);
  if (reason) {
    process.stderr.write(`${reason}\n`);
    process.exitCode = 2;
  }
}
