// PreToolUse for Bash. The proposed command is data: never execute it or print it.
import { readSync } from "node:fs";
import { readShell } from "./fetch-guard-shell.mjs";
import { fetchesInCode, safeSourceCommand, sourceType, writesDownload } from "./fetch-guard-sources.mjs";
import { executableIndex, program } from "./fetch-guard-wrappers.mjs";

const COMMAND_LIMIT = 64 * 1024;
const INPUT_LIMIT = 4 * COMMAND_LIMIT;
const SHELLS = /^(?:sh|bash|zsh|dash|ash|hush|ksh\d*|mksh|fish|csh|tcsh|pwsh|powershell|cmd)$/;
const POWERSHELL = /^(?:pwsh|powershell)$/;
const EXPRESSIONS = /^(?:eval|iex|invoke-expression)$/;
const INTERPRETERS = /^(?:node(?:js)?|python(?:[23](?:\.\d+)?)?|py|perl|ruby|php|lua(?:jit)?|deno|bun|tsx|ts-node|awk|gawk|mawk)$/;
const SINKS = /^(?:source|\.|&|chmod|exec|xargs)$/;
const HINTS = {
  "download-to-shell": "Download to a file and inspect it first.",
  "decode-to-shell": "Decode to a file and inspect it first.",
  "download-then-run": "Download and inspect the file before running it.",
  "cannot-parse": "Use a complete, supported shell command.",
};

const fail = () => { throw new Error("Invalid hook input or unsupported shell syntax"); };
const word = (text) => ({ text, parts: [], dynamic: false, quoted: true });

function readCall() {
  const buffer = Buffer.alloc(INPUT_LIMIT + 1);
  let size = 0;
  while (size <= INPUT_LIMIT) {
    const count = readSync(0, buffer, size, buffer.length - size);
    if (count === 0) return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
    size += count;
  }
  fail();
}

function checkedText(text) {
  if (Buffer.byteLength(text) > COMMAND_LIMIT || text.includes("\0")) fail();
  return text;
}

function callCommands(call) {
  if (!call || typeof call !== "object" || Array.isArray(call) ||
      (call.tool_name !== undefined && typeof call.tool_name !== "string")) fail();
  const input = call.tool_input;
  if (!input || typeof input !== "object" || Array.isArray(input)) fail();
  const command = input.command;
  if (typeof command === "string" && command.trim()) {
    const powershell = /^\s*(?:&\s|\$[a-z_][\w:]*\s*=)/i.test(command);
    return readShell(checkedText(command), powershell);
  }
  if (!Array.isArray(command) || !command.length || command.some((arg) => typeof arg !== "string")) fail();
  checkedText(command.join("\n"));
  return [{ words: command.map(word), redirects: [], op: "" }];
}

const literal = (token) => !token.dynamic && !token.parts.length;
const PS_VALUES = /^-(?:executionpolicy|ep|inputformat|outputformat|version|workingdirectory|windowstyle|configurationname|settingsfile)$/;
const PS_COMMAND = /^-(?:c|co|com|comm|comma|comman|command|commandwithargs|cwa)(?::|$)/;
const PS_ENCODED = /^-(?:e|ec|en|enc|enco|encod|encode|encoded|encodedc(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)(?::|$)/;

function shellOptions(name, args) {
  const ps = POWERSHELL.test(name);
  for (let i = 0; i < args.length; i++) {
    const text = ps ? args[i].text.toLowerCase() : args[i].text;
    if (text === "-") return {};
    if (!literal(args[i])) return {};
    if (ps) {
      if (PS_ENCODED.test(text)) return { encoded: true };
      if (PS_COMMAND.test(text)) {
        const colon = text.indexOf(":");
        const code = colon >= 0 ? [word(args[i].text.slice(colon + 1)), ...args.slice(i + 1)] : args.slice(i + 1);
        return { code };
      }
      if (PS_VALUES.test(text)) i++;
      else if (!/^-(?:nologo|nol|noprofile|nop|noninteractive|noni|noexit|noe|sta|mta|login|interactive)$/.test(text)) return {};
      continue;
    }
    if (name === "cmd" && /^\/[ck]$/i.test(text)) return { code: args.slice(i + 1) };
    if (text === "--" || !/^(?:[-+]|\/[a-z]+$)/i.test(text)) return {};
    if (/^--(?:rcfile|init-file|startup-file)(?:=|$)/.test(text)) {
      if (!text.includes("=")) i++;
      continue;
    }
    if (/^[+-][a-z]*[oO]$/.test(text)) { i++; continue; }
    if (/^(?:-[a-z]*c[a-z]*|--command)$/.test(text)) {
      const start = args[i + 1]?.text === "--" ? i + 2 : i + 1;
      return { code: args.slice(start, start + 1) };
    }
  }
  return {};
}

function commandWords(words) {
  const [first, second, ...rest] = words;
  if (!first) return words;
  if (!first.quoted && first.text === "&") return words.slice(1);
  if (!first.powershell) return words;
  const assigned = /^\$\{?[a-z_][\w:]*\}?(?:=(.*))?$/is.exec(first.text);
  if (!assigned) return words;
  if (assigned[1] !== undefined) return assigned[1] ? [{ ...first, text: assigned[1] }, ...words.slice(1)] : words.slice(1);
  if (!second?.text.startsWith("=")) return words;
  return second.text.length > 1 ? [{ ...second, text: second.text.slice(1) }, ...rest] : rest;
}

function inspectScripts(name, args, redirects, state, depth) {
  const shell = SHELLS.test(name);
  const ps = POWERSHELL.test(name) || /^(?:iex|invoke-expression)$/.test(name);
  const { code, encoded } = shell ? shellOptions(name, args) : { code: EXPRESSIONS.test(name) ? args : null };
  if (encoded) state.decode = true;
  if (code?.length) {
    const script = code.map(({ text }) => text).join(" ");
    if (script.trim()) inspectList(readShell(script, ps), state, depth + 1);
  }
  for (const { op, word: target, body } of redirects) {
    if (/^0*<<<$/.test(op) && (shell || INTERPRETERS.test(name))) {
      // Dynamic substitutions have already been inspected. Literal non-shell scripts cannot be validated here.
      if (!literal(target)) state.unreadableScript = true;
      else if (target.text && shell) inspectList(readShell(target.text, ps), state, depth + 1);
      else if (target.text) fail();
    } else if (shell && /^0*<<-?$/.test(op) && body) {
      inspectList(readShell(body, ps), state, depth + 1);
    }
  }
}

function inspect(command, state, depth) {
  const { words, redirects } = command;
  const tokens = commandWords(words);
  const wrappers = [];
  const index = executableIndex(tokens, wrappers);
  if (index < 0) fail();
  const [head, ...args] = tokens.slice(index);
  const name = program(head?.text);
  const texts = args.map(({ text }) => text);
  const source = sourceType(name, texts);
  const interpreter = INTERPRETERS.test(name);
  if (source === "download" || (interpreter && fetchesInCode(texts))) state.download = true;
  if (source === "decode") state.decode = true;
  if (SHELLS.test(name) || interpreter || EXPRESSIONS.test(name) ||
      [head, ...wrappers].some((token) => token && (SINKS.test(program(token.text)) || /[\\/]/.test(token.text))) ||
      (!words[0]?.quoted && words[0]?.text === "&") ||
      (head && !head.parts.some(({ kind }) => kind === "group") && (!literal(head) || !name))) state.sink = true;
  if (writesDownload(name, texts, redirects, command.op)) state.writesFile = true;

  for (const token of [...words, ...redirects.map(({ word: target }) => target)]) {
    for (const { list } of token.parts) inspectList(list, state, depth + 1);
  }
  inspectScripts(name, args, redirects, state, depth);
}

function inspectList(list, state, depth = 0) {
  if (depth > 32) fail();
  for (const command of list) inspect(command, state, depth);
}

function check(list) {
  const state = { download: false, decode: false, sink: false, writesFile: false, unreadableScript: false };
  inspectList(list, state);
  if (state.sink && state.download) return state.writesFile ? "download-then-run" : "download-to-shell";
  if (state.sink && state.decode) return "decode-to-shell";
  if (state.unreadableScript) return "cannot-parse";
  const source = state.download ? "download" : state.decode ? "decode" : null;
  return source && !safeSourceCommand(list, source) ? "cannot-parse" : null;
}

let rule;
try {
  rule = check(callCommands(readCall()));
} catch {
  rule = "cannot-parse";
}
if (rule) {
  process.stderr.write(`blocked ${rule}: ${HINTS[rule]}\n`);
  process.exitCode = 2;
}
