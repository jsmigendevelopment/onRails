// PreToolUse for Bash. The proposed command is data: never execute it or print it.
import { readSync } from "node:fs";
import { safeFetchOutput } from "./fetch-guard-filters.mjs";
import { readShell } from "./fetch-guard-shell.mjs";
import { fetchesInCode, githubTextArguments, isEncodedSwitch, plainScpTransfer, rawSources, safeSourceCommand, sourceType, standaloneSourceCommand, writesDownload } from "./fetch-guard-sources.mjs";
import { executableIndex, program } from "./fetch-guard-wrappers.mjs";

const COMMAND_LIMIT = 64 * 1024;
const INPUT_LIMIT = 4 * COMMAND_LIMIT;
const SHELLS = /^(?:sh|bash|zsh|dash|ash|hush|ksh\d*|mksh|fish|csh|tcsh|pwsh|powershell|cmd)$/;
const POWERSHELL = /^(?:pwsh|powershell)$/;
const EXPRESSIONS = /^(?:eval|iex|invoke-expression)$/;
const INTERPRETERS = /^(?:node(?:js)?|python(?:[23](?:\.\d+)?)?|py|perl|ruby|php|lua(?:jit)?|deno|bun|tsx|ts-node|awk|gawk|mawk)$/;
const SINKS = /^(?:source|\.|&|chmod|exec|xargs)$/;
const RAW_SINK = /(?<![\w-])(?:sh|bash|zsh|dash|ksh\d*|fish|pwsh|powershell|python(?:[23](?:\.\d+)?)?|node(?:js)?|ruby|perl|php|source|eval|exec|iex|invoke-expression|chmod|xargs)(?![\w-])/i;
const DOT_SINK = /(?:^|[\s=;|&(){}<>'"`])\.(?=$|[\s;|&(){}<>'"`])/;
const GIT_METADATA_PATH = /(?:^|[\\/])(?:\.git[\\/]|(?:FETCH_HEAD|ORIG_HEAD)$)/i;
const GLOB_NAME = /[*?{]|\[.+\]/;
const ENV_SINK = /(?<![\w-])env['"]?\s+['"]?-S(?=$|[\s'"`])/;
const HINTS = {
  "download-to-shell": "Download to a file and inspect it first.",
  "decode-to-shell": "Decode to a file and inspect it first.",
  "download-then-run": "Download and inspect the file before running it.",
  "git-metadata-execution": "Run a script from the working tree.",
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

function readCommand(call) {
  if (!call || typeof call !== "object" || Array.isArray(call) ||
      (call.tool_name !== undefined && typeof call.tool_name !== "string")) fail();
  const input = call.tool_input;
  if (!input || typeof input !== "object" || Array.isArray(input)) fail();
  const command = input.command;
  if (typeof command === "string" && command.trim()) return command;
  if (!Array.isArray(command) || typeof command[0] !== "string" || !command[0].trim() ||
      command.some((arg) => typeof arg !== "string")) fail();
  return command;
}

function parsedCommand(command, allowControls) {
  if (Array.isArray(command)) {
    let start = 0;
    const words = command.map((text) => {
      const end = start + text.length;
      const token = { ...word(text), span: { start, end } };
      start = end + 1;
      return token;
    });
    return { list: [{ words, redirects: [], op: "" }], sawComment: false };
  }
  const powershell = /^\s*(?:&\s|\$[a-z_][\w:]*\s*=)/i.test(command);
  return readShell(command, powershell, allowControls, 0);
}

const literal = (token) => !token.dynamic && !token.parts.length;
const PS_VALUES = /^-(?:executionpolicy|ep|inputformat|outputformat|version|workingdirectory|windowstyle|configurationname|settingsfile)$/;
const PS_COMMAND = /^-(?:c|co|com|comm|comma|comman|command|commandwithargs|cwa)(?::|$)/;
const PS_FLAGS = /^-(?:nologo|nol|noprofile|nop|noninteractive|noni|noexit|noe|sta|mta|login|interactive|help|h|\?|v|version)$/;
const SHELL_FLAGS = /^[+-][abcefhiklmnoprstuvxBDEHNPTO]+$/;
const SHELL_LONG_FLAGS = /^--(?:debugger|dump-po-strings|dump-strings|help|login|noprofile|norc|posix|restricted|verbose|version|no-config|no-execute|interactive|private)$/;

// PowerShell reads a switch under a "-", en dash, em dash or horizontal bar, and on Windows under a "/" too.
const PS_DASH = /^[\u2010-\u2015\u2212]/;
const PS_SLASH_SWITCH = /^\/[a-z?]+(?::|$)/i;

function powershellOptions(args) {
  for (let i = 0; i < args.length; i++) {
    const given = args[i].text;
    // A path such as /tmp/x.ps1 is a script file, not a switch.
    if (given.startsWith("/") && !PS_SLASH_SWITCH.test(given)) return {};
    const text = given.replace(PS_DASH, "-").replace(/^\//, "-").toLowerCase();
    if (!text.startsWith("-") || text === "-" || text === "--" || /^-(?:f|file)$/.test(text)) return {};
    if (!literal(args[i])) fail();
    if (isEncodedSwitch(given)) return { encoded: true };
    if (PS_COMMAND.test(text)) {
      const colon = text.indexOf(":");
      const code = colon >= 0 ? [word(args[i].text.slice(colon + 1)), ...args.slice(i + 1)] : args.slice(i + 1);
      return { code };
    }
    if (PS_FLAGS.test(text)) continue;
    if (!PS_VALUES.test(text) || !args[++i]) fail();
  }
  return {};
}

function shellOptions(name, args) {
  if (POWERSHELL.test(name)) return powershellOptions(args);
  let wantsCode = false;
  let at = 0;
  for (; at < args.length; at++) {
    const { text } = args[at];
    if (name === "cmd" && /^\/[ck]$/i.test(text)) return { code: args.slice(at + 1) };
    if (name === "cmd" && /^\/(?:[asqud]|[efv]:(?:on|off))$/i.test(text)) continue;
    if (text === "--") { at++; break; }
    if (text === "-" || !/^[+-]/.test(text)) break;
    if (!literal(args[at])) fail();
    if (/^--(?:rcfile|init-file|startup-file)(?:=.+)?$/.test(text)) {
      if (!text.includes("=") && !args[++at]) fail();
      continue;
    }
    if (text === "--command") return { code: args.slice(at + 1, at + 2) };
    if (SHELL_LONG_FLAGS.test(text)) continue;
    if (!SHELL_FLAGS.test(text)) fail();
    if (text[0] === "-" && text.includes("c")) wantsCode = true;
    // An option name follows -o/-O, including after -c in a combined option.
    if (/[oO]$/.test(text) && args[at + 1]) at++;
  }
  return wantsCode ? { code: args.slice(at, at + 1) } : {};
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

function scriptOffset(code, script, text) {
  const token = code[0];
  if (code.length !== 1 || !literal(token) || !token.span) return undefined;
  const { start, end } = token.span;
  const raw = text.slice(start, end);
  if (raw === script) return start;
  // An untouched slice can share the original text's offsets. Reassembled code cannot.
  if (/^['"]/.test(raw) && raw.at(-1) === raw[0] && raw.slice(1, -1) === script) return start + 1;
  return undefined;
}

function inspectScripts(name, args, redirects, state, depth) {
  const shell = SHELLS.test(name);
  const interpreter = INTERPRETERS.test(name);
  const ps = POWERSHELL.test(name) || /^(?:iex|invoke-expression)$/.test(name);
  const { code, encoded } = shell ? shellOptions(name, args) : { code: EXPRESSIONS.test(name) ? args : null };
  if (encoded) state.decode = true;
  if (shell || interpreter || name === "." || name === "source") {
    // Inline shell code is parsed below, where a metadata path used as data stays data.
    state.gitMetadataExecution ||= args.some((arg) => !code?.includes(arg) && GIT_METADATA_PATH.test(arg.text)) ||
      redirects.some(({ op, word }) => /^0*<(?:>)?$/.test(op) && GIT_METADATA_PATH.test(word.text));
  }
  // Code built at run time cannot be read, so eval and iex of it are refused.
  if (EXPRESSIONS.test(name) && args.some((arg) => !literal(arg))) state.unreadableScript = true;
  if (code?.length) {
    const script = code.map(({ text }) => text).join(" ");
    if (script.trim()) {
      const offset = scriptOffset(code, script, state.text);
      inspectList(readShell(script, ps, state.allowControls, offset).list, state, depth + 1);
    }
  }
  for (const { op, word: target, body } of redirects) {
    if (/^0*<<<$/.test(op) && (shell || interpreter)) {
      // Dynamic substitutions have already been inspected. Literal non-shell scripts cannot be validated here.
      if (!literal(target)) state.unreadableScript = true;
      else if (target.text && shell) inspectList(readShell(target.text, ps, state.allowControls).list, state, depth + 1);
      else if (target.text) fail();
    } else if (shell && /^0*<<-?$/.test(op) && body) {
      inspectList(readShell(body, ps, state.allowControls).list, state, depth + 1);
    }
  }
}

function omitRaw(state, token) {
  if (token.span) state.omissions.push(token.span);
}

function plainTransfer(head, name, args, texts, command, state) {
  if (head?.text !== name || !literal(head)) return false;
  if (command.redirects.length || command.op.startsWith("|")) return false;
  // Git fetch status is not a downloaded script. Retain all other source evidence.
  if (name === "git" && [";", "\n", "&&", "||"].includes(command.op) &&
      args[0]?.text === "fetch" && literal(args[0])) omitRaw(state, args[0]);
  if (name !== "scp" || !args.every(literal) || !plainScpTransfer(texts)) return false;
  for (const arg of args) omitRaw(state, arg);
  return true;
}

function inspect(command, state, depth) {
  const { words, redirects } = command;
  if (words.some(({ control }) => control)) state.control = true;
  const tokens = commandWords(words);
  const wrappers = [];
  const index = executableIndex(tokens, wrappers);
  if (index < 0) fail();
  const [head, ...args] = tokens.slice(index);
  if (head && !head.text && literal(head)) fail();
  const name = program(head?.text);
  const texts = args.map(({ text }) => text);
  // Git metadata can contain fetched data even when this command does not fetch.
  state.gitMetadataExecution ||= GIT_METADATA_PATH.test(head?.text ?? "");
  if (head?.text === "gh" && literal(head)) {
    for (const token of githubTextArguments(args)) omitRaw(state, token);
  }
  const source = sourceType(name, texts);
  const copy = plainTransfer(head, name, args, texts, command, state);
  const interpreter = INTERPRETERS.test(name);
  if (copy) state.copy = true;
  else if (source === "download" || (interpreter && fetchesInCode(texts))) state.download = true;
  if (source === "decode") state.decode = true;
  const namedSink = SHELLS.test(name) || interpreter || EXPRESSIONS.test(name) ||
    [head, ...wrappers].some((token) => token && (SINKS.test(program(token.text)) || /[\\/]/.test(token.text))) ||
    (!words[0]?.quoted && words[0]?.text === "&");
  // A program name built at run time could be a downloader or decoder.
  const unreadableName = head && !head.parts.some(({ kind }) => kind === "group") &&
    (!literal(head) || !name || GLOB_NAME.test(head.text));
  if (namedSink || unreadableName) state.sink = true;
  if (namedSink) state.namedSink = true;
  if (unreadableName) state.unreadableNames++;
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

function rawEvidence(text, omissions) {
  let at = 0;
  const fragments = [];
  for (const { start, end } of omissions.sort((a, b) => a.start - b.start)) {
    if (start < at) continue;
    fragments.push(text.slice(at, start));
    at = end;
  }
  fragments.push(text.slice(at));
  text = fragments.join(";");
  // Quotes and line continuations can split a word the shell later joins, so match each form of the text.
  const views = [text, text.replace(/\\\r?\n/g, ""), text.replace(/\$(?=')|["'\\]/g, "")];
  const found = views.map(rawSources);
  const download = found.some((view) => view.download);
  const decode = found.some((view) => view.decode);
  const rawExecution = found.some((view) => view.encoded) ||
    views.some((view) => RAW_SINK.test(view) || ENV_SINK.test(view));
  const rawSink = rawExecution || views.some((view) => DOT_SINK.test(view));
  return { download, decode, rawExecution, rawSink };
}

function check(command) {
  const text = checkedText(Array.isArray(command) ? command.join("\n") : command);
  // The legacy reader treats carriage returns as whitespace, but Bash can read them as part of a word.
  const allowNewSyntax = !text.includes("\r");
  const { list, sawComment } = parsedCommand(command, allowNewSyntax);
  if (!sawComment && safeSourceCommand(list)) return null;

  const state = {
    download: false, decode: false, copy: false, sink: false, namedSink: false, unreadableNames: 0,
    writesFile: false, unreadableScript: false, control: false, gitMetadataExecution: false,
    allowControls: allowNewSyntax, text, omissions: [],
  };
  inspectList(list, state);
  if (state.gitMetadataExecution) return "git-metadata-execution";
  // Keep the raw scan for comments and executable text outside the proven argument positions.
  const { download, decode, rawExecution, rawSink } = rawEvidence(text, allowNewSyntax ? state.omissions : []);
  // Only a proven literal pipeline can disambiguate filter code such as jq's dot.
  if (allowNewSyntax && !sawComment && !rawExecution && typeof command === "string" && !text.trimEnd().includes("\n") &&
      safeFetchOutput(list)) return null;
  const sink = rawSink || state.sink;
  if (state.control && (state.download || state.decode || state.copy || state.unreadableNames ||
      (sink && (download || decode)))) return "cannot-parse";
  // Two unreadable program names, or one beside a named sink, may be a download piped to a shell.
  if (state.unreadableNames > 1 || (state.unreadableNames && (rawSink || state.namedSink))) return "download-to-shell";
  if (sink && (download || state.download || state.copy)) return state.writesFile ? "download-then-run" : "download-to-shell";
  if (sink && (decode || state.decode)) return "decode-to-shell";
  if (state.unreadableScript) return "cannot-parse";
  const source = state.download ? "download" : state.decode ? "decode" : null;
  return source && !standaloneSourceCommand(list, source) ? "cannot-parse" : null;
}

let rule;
try {
  rule = check(readCommand(readCall()));
} catch {
  rule = "cannot-parse";
}
if (rule) {
  process.stderr.write(`blocked ${rule}: ${HINTS[rule]}\n`);
  process.exitCode = 2;
}
