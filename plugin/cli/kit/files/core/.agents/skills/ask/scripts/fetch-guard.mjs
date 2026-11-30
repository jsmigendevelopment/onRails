// PreToolUse for Bash. The proposed command is data: never execute it or print it.
import { readSync } from "node:fs";
let readShell, continuesPipe, program, executableIndex;
let literal, readsDownloaded, recordFileWrites, runsFile;

const COMMAND_LIMIT = 64 * 1024;
const INPUT_LIMIT = 4 * COMMAND_LIMIT;
const DOWNLOAD = 1;
const DECODE = 2;
const FILE = 4;
const DOWNLOADERS = /^(?:curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm)$/;
const SHELLS = /^(?:sh|bash|zsh|dash|ash|hush|pwsh|powershell)$/;
const POWERSHELL = /^(?:pwsh|powershell)$/;
const EXPRESSIONS = /^(?:eval|iex|invoke-expression)$/;
const INTERPRETERS = /^(?:node(?:js)?|python(?:[23](?:\.\d+)?)?|perl|ruby|php)$/;
const ASSIGN = /^([a-z_]\w*)=/i;
const VARIABLE = /\$\{?([a-z_]\w*)\}?/gi;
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
  if (typeof command === "string" && command.trim()) return readShell(checkedText(command));
  if (!Array.isArray(command) || !command.length || command.some((arg) => typeof arg !== "string")) fail();
  checkedText(command.join("\n"));
  return [{ words: command.map(word), redirects: [], op: "" }];
}

function sourceType(name, args) {
  if (DOWNLOADERS.test(name)) return DOWNLOAD;
  if (name === "base64" && args.some((arg) => /^(?:--decode|-[a-zA-Z]*[dD][a-zA-Z]*)$/.test(arg))) return DECODE;
  if (name === "xxd" && args.some((arg) => /^-r/.test(arg))) return DECODE;
  if (name === "certutil" && args.some((arg) => /^-decode(?:hex)?$/i.test(arg))) return DECODE;
  return /^\[convert\]::frombase64string$/i.test(name) ? DECODE : 0;
}

function inlineCode(name, args) {
  if (EXPRESSIONS.test(name)) return args.map(({ text }) => text).join(" ");
  for (let i = 0; i < args.length; i++) {
    const text = POWERSHELL.test(name) ? args[i].text.toLowerCase() : args[i].text;
    if (text === "--" || !text.startsWith("-")) return null;
    if (POWERSHELL.test(name)) {
      if (/^-(?:e|ec|en|enc|enco|encod|encode|encoded|encodedcommand)(?::|$)/i.test(text)) return DECODE;
      if (/^-(?:c|command)$/.test(text)) return args.slice(i + 1).map((item) => item.text).join(" ");
      if (/^-(?:executionpolicy|ep|inputformat|outputformat|version|workingdirectory|windowstyle|configurationname)$/.test(text)) {
        i++;
      }
    } else if (/^(?:-[a-z]*c[a-z]*|--command)$/.test(text)) {
      return (args[i + 1]?.text === "--" ? args[i + 2] : args[i + 1])?.text ?? null;
    }
  }
  return null;
}

function taintRule(taint) {
  if (taint & DOWNLOAD) return "download-to-shell";
  if (taint & DECODE) return "decode-to-shell";
  if (taint & FILE) return "download-then-run";
  return null;
}

const variableKey = (token, name) => token.powershell ? `$${name.toLowerCase()}` : name;

function wordTaint(token, state, depth, pipe = 0) {
  let taint = 0;
  for (const part of token.parts) {
    if (part.kind === "output") continue;
    const input = part.kind === "group" ? pipe : 0;
    taint |= inspectList(part.list, state, depth + 1, input);
  }
  if (token.dynamic) {
    for (const [, name] of token.text.matchAll(VARIABLE)) taint |= state.variables.get(variableKey(token, name)) ?? 0;
  }
  return taint;
}

function powershellAssignment(words) {
  const [first, second] = words;
  const match = /^\$([a-z_]\w*)(?:=(.*))?$/is.exec(first?.text);
  if (!match) return null;
  const [, name, compact] = match;
  if (!first.powershell && (compact !== undefined || second?.text !== "=")) return null;
  if (compact === undefined && !second?.text.startsWith("=")) return null;
  const equals = compact === undefined ? second : first;
  const text = compact ?? second.text.slice(1);
  const rest = words.slice(compact === undefined ? 2 : 1);
  const rhs = { ...equals, text, dynamic: equals.dynamic && text.includes("$") };
  return { key: variableKey(first, name), tokens: text || rhs.parts.length ? [rhs, ...rest] : rest };
}

function inspect(command, state, depth, pipe) {
  const { words, redirects } = command;
  const assignment = powershellAssignment(words);
  const tokens = assignment?.tokens ?? words;
  const at = executableIndex(tokens);
  const [head, ...args] = at < 0 ? [] : tokens.slice(at);
  const name = program(head?.text);
  const sink = SHELLS.test(name) || INTERPRETERS.test(name) || EXPRESSIONS.test(name) || name === "source" || name === ".";
  const texts = args.map(({ text }) => text);
  const source = sourceType(name, texts);
  const inputs = redirects.filter(({ op }) => /^0*</.test(op));
  const values = tokens.map((token) => wordTaint(token, state, depth, pipe));
  const redirectsTaint = inputs.reduce((taint, item) => taint | wordTaint(item.word, state, depth), 0);
  const fileTaint = readsDownloaded(state, name, args, inputs) ? FILE : 0;
  const incoming = pipe | redirectsTaint | fileTaint | values.reduce((taint, value) => taint | value, 0);
  if (at < 0 && incoming) fail();
  const grouped = head?.parts.some(({ kind }) => kind === "group");
  if (sink || (head && !grouped && (!name || head.dynamic))) state.rule ||= taintRule(incoming);
  if (name && runsFile(state, name, head, args, sink)) state.rule ||= "download-then-run";
  for (const [i, token] of tokens.entries()) {
    const env = ASSIGN.exec(token.text);
    if (!env) break;
    state.variables.set(env[1], values[i]);
  }
  const inline = nestedShell(name, args, state, depth, pipe) |
    stdinScript(name, inputs, state, depth, incoming);
  const output = source | incoming | inline;
  recordFileWrites(state, name, args, redirects, Boolean(source & DOWNLOAD), Boolean(output & (DOWNLOAD | FILE)));
  for (const item of redirects) {
    if (!/^0*</.test(item.op)) wordTaint(item.word, state, depth);
  }
  for (const token of [...tokens, ...redirects.map(({ word: target }) => target)]) {
    for (const part of token.parts) {
      if (part.kind === "output") inspectList(part.list, state, depth + 1, output);
    }
  }
  if (assignment) {
    state.variables.set(assignment.key, output);
    return 0;
  }
  return output;
}

function nestedShell(name, args, state, depth, pipe) {
  if (!SHELLS.test(name) && !EXPRESSIONS.test(name)) return 0;
  const code = inlineCode(name, args);
  if (code === DECODE) state.rule ||= "decode-to-shell";
  if (typeof code === "string" && code) {
    return inspectList(readShell(code, POWERSHELL.test(name) || name === "iex" || name === "invoke-expression"), state, depth + 1, pipe);
  }
  return 0;
}

function stdinScript(name, inputs, state, depth, incoming) {
  const shell = SHELLS.test(name);
  if (!shell && !INTERPRETERS.test(name)) return 0;
  let output = 0;
  for (const { op, word: target, body } of inputs) {
    if (/^0*<<<$/.test(op)) {
      if (taintRule(incoming)) continue;
      const code = literal(target);
      // The shell parser cannot validate a script in another interpreter's language.
      if (code === undefined || (code && !shell)) fail();
      if (code) output |= inspectList(readShell(code, POWERSHELL.test(name)), state, depth + 1);
    } else if (shell && body) {
      output |= inspectList(readShell(body, POWERSHELL.test(name)), state, depth + 1);
    }
  }
  return output;
}

function inspectList(list, state, depth = 0, inherited = 0) {
  if (depth > 32) fail();
  let output = 0;
  let pipe;
  for (const command of list) {
    const next = inspect(command, state, depth, pipe ?? inherited);
    if (continuesPipe(command.op)) pipe = next;
    else { pipe = undefined; output |= next; }
  }
  return output;
}

try {
  ({ readShell, continuesPipe } = await import("./fetch-guard-shell.mjs"));
  ({ program, executableIndex } = await import("./fetch-guard-wrappers.mjs"));
  ({ literal, readsDownloaded, recordFileWrites, runsFile } = await import("./fetch-guard-files.mjs"));
  const commands = callCommands(readCall());
  const state = { rule: null, files: new Set(), variables: new Map(), unknownFile: false };
  inspectList(commands, state);
  if (state.rule) {
    process.stderr.write(`blocked ${state.rule}: ${HINTS[state.rule]}\n`);
    process.exitCode = 2;
  }
} catch {
  process.stderr.write(`blocked cannot-parse: ${HINTS["cannot-parse"]}\n`);
  process.exitCode = 2;
}
