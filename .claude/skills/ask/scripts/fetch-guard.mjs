// PreToolUse for Bash. The proposed command is data: never execute it or print it.
import { readSync } from "node:fs";
import { posix } from "node:path";
let readShell, continuesPipe, base, commandWords;

const COMMAND_LIMIT = 64 * 1024;
const INPUT_LIMIT = 4 * COMMAND_LIMIT;
const DOWNLOAD = 1;
const DECODE = 2;
const FILE = 4;
const DOWNLOADERS = /^(?:curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm)$/;
const SHELLS = /^(?:sh|bash|zsh|dash|pwsh|powershell)$/;
const POWERSHELL = /^(?:pwsh|powershell)$/;
const EXPRESSIONS = /^(?:eval|iex|invoke-expression)$/;
const SINKS = /^(?:sh|bash|zsh|dash|pwsh|powershell|node(?:js)?|python(?:[23](?:\.\d+)?)?|perl|ruby|php|eval|iex|invoke-expression|source|\.)$/;
const ASSIGN = /^([a-z_]\w*)=/i;
const VARIABLE = /\$\{?([a-z_]\w*)\}?/gi;
const HINTS = {
  "download-to-shell": "Download to a file and inspect it first.",
  "decode-to-shell": "Decode to a file and inspect it first.",
  "download-then-run": "Download and inspect the file before running it.",
  "cannot-parse": "Use a complete, supported shell command.",
};

const program = (text) => base(text).toLowerCase();
const fail = () => { throw new Error("Invalid hook input or unsupported shell syntax"); };
const word = (text) => ({ text, parts: [], dynamic: false, quoted: true });
const basename = (text) => posix.basename(text.replaceAll("\\", "/"));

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

// A name can come from a literal output option, a redirect, or the remote URL.
function fileOptions(name, args) {
  const paths = [];
  const urls = [];
  let remoteName = name === "wget";
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const text = arg.text;
    if (options && text === "--") { options = false; continue; }
    if (!options || !text.startsWith("-")) {
      urls.push(remoteFile(arg));
      continue;
    }
    if (/^(?:--output(?:-document)?|-outfile)$/i.test(text)) paths.push(literal(args[++i]));
    else if (/^(?:--output(?:-document)?=|-outfile:)/i.test(text)) {
      paths.push(literal(arg)?.replace(/^[^=:]*[=:]/, ""));
    } else if (name === "curl" && /^--remote-name(?:-all)?$/.test(text)) remoteName = true;
    else if (/^-[^-]/.test(text) && (name === "curl" || name === "wget")) {
      const local = (name === "curl" ? /^-[a-zA-Z]*?o(.*)$/ : /^-[a-zA-Z]*?O(.*)$/).exec(text);
      if (local) {
        if (!local[1] && !arg.parts.length) paths.push(literal(args[++i]));
        else paths.push(literal(arg) === undefined ? undefined : local[1]);
      } else if (name === "curl" && /^-[a-zA-Z]*O[a-zA-Z]*$/.test(text)) remoteName = true;
    }
  }
  if (remoteName && (name !== "wget" || !paths.length)) paths.push(...urls);
  return paths;
}

function literal(token) {
  return token && !token.dynamic && !token.parts.length ? token.text : undefined;
}

function remoteFile(token) {
  // Keep both regular host/path spellings and explicit URLs. A dynamic URL can
  // produce any file name, so a later run or chmod has to be treated as related.
  const text = literal(token);
  if (text === undefined) return undefined;
  const path = text.replace(/^[a-z][a-z\d+.-]*:\/\//i, "").replace(/[?#].*$/, "");
  return path.includes("/") ? basename(path) : undefined;
}

function rememberFiles(state, name, args, redirects) {
  const paths = fileOptions(name, args);
  for (const { op, word: target } of redirects) {
    if (/^(?:1?|&)>>?$|^1?>\|$/.test(op)) paths.push(literal(target));
  }
  for (const path of paths) {
    if (!path) state.unknownFile = true;
    else if (path !== "-") state.files.add(basename(path));
  }
}

function readsFile(state, token, direct = false) {
  if (!token) return false;
  const dynamic = token.dynamic || token.parts.length > 0;
  return state.files.has(basename(token.text)) || (dynamic && state.files.size > 0) ||
    (state.unknownFile && (!direct || dynamic || /[\\/]/.test(token.text)));
}

function runsFile(state, name, head, args, redirects) {
  if (readsFile(state, head, true)) return true;
  if (SINKS.test(name)) {
    return args.some((arg) => !arg.text.startsWith("-") && readsFile(state, arg)) ||
      redirects.some(({ op, word: target }) => /^(?:0)?<$/.test(op) && readsFile(state, target));
  }
  if (name !== "chmod") return false;
  const mode = args.findIndex(({ text }) => /[+=][rwxXstugo]*[xX]/.test(text) ||
    (/^[0-7]{3,4}$/.test(text) && (Number.parseInt(text, 8) & 0o111) !== 0));
  return mode >= 0 && args.slice(mode + 1).some((arg) => readsFile(state, arg));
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

function wordTaint(token, state, depth, pipe = 0) {
  let taint = 0;
  for (const part of token.parts) {
    if (part.kind === "output") continue;
    const input = part.kind === "group" ? pipe : 0;
    taint |= inspectList(part.list, state, depth + 1, input);
  }
  if (token.dynamic) {
    for (const [, name] of token.text.matchAll(VARIABLE)) taint |= state.variables.get(name) ?? 0;
  }
  return taint;
}

function simpleWords(tokens) {
  const offset = tokens[0]?.text === "&" ? 1 : 0;
  const list = tokens.slice(offset);
  // Reuse the registry's wrapper handling. Redirections were already read, so keep
  // operator-shaped literal arguments from being stripped a second time.
  const flattened = list.map(({ text }) => /^[\d&]*[<>]/.test(text) ? `\0${text}` : text);
  const { words } = commandWords(flattened);
  return list.slice(list.length - words.length);
}

function inspect(command, state, depth, pipe) {
  const { words, redirects } = command;
  const powershellAssign = /^\$[a-z_]\w*$/i.test(words[0]?.text) && words[1]?.text === "=";
  const tokens = powershellAssign ? words.slice(2) : words;
  const [head, ...args] = simpleWords(tokens);
  const name = program(head?.text);
  const texts = args.map(({ text }) => text);
  const source = sourceType(name, texts);
  const inputs = redirects.filter(({ op }) => /^(?:0)?</.test(op));
  const values = tokens.map((token) => wordTaint(token, state, depth, pipe));
  const redirectsTaint = inputs.reduce((taint, item) => taint | wordTaint(item.word, state, depth), 0);
  const incoming = pipe | redirectsTaint | values.reduce((taint, value) => taint | value, 0);
  const grouped = head?.parts.some(({ kind }) => kind === "group");
  if (SINKS.test(name) || (head && !grouped && (!name || head.dynamic))) state.rule ||= taintRule(incoming);
  if (name) {
    if (runsFile(state, name, head, args, redirects)) state.rule ||= "download-then-run";
    if (source === DOWNLOAD) rememberFiles(state, name, args, redirects);
  }
  for (const [i, token] of tokens.entries()) {
    const assignment = ASSIGN.exec(token.text);
    if (!assignment) break;
    state.variables.set(assignment[1], values[i]);
  }
  const inline = nestedShell(name, args, inputs, state, depth, pipe);
  const output = source | incoming | inline |
    (name === "cat" && args.some((arg) => readsFile(state, arg)) ? FILE : 0);
  for (const item of redirects) {
    if (!/^(?:0)?</.test(item.op)) wordTaint(item.word, state, depth);
  }
  for (const token of [...tokens, ...redirects.map(({ word: target }) => target)]) {
    for (const part of token.parts) {
      if (part.kind === "output") inspectList(part.list, state, depth + 1, output);
    }
  }
  if (powershellAssign) {
    state.variables.set(words[0].text.slice(1), output);
    return 0;
  }
  return output;
}

function nestedShell(name, args, inputs, state, depth, pipe) {
  if (!SHELLS.test(name) && !EXPRESSIONS.test(name)) return 0;
  const code = inlineCode(name, args);
  if (code === DECODE) state.rule ||= "decode-to-shell";
  let output = 0;
  if (typeof code === "string" && code) {
    output = inspectList(readShell(code, POWERSHELL.test(name) || name === "iex" || name === "invoke-expression"), state, depth + 1, pipe);
  }
  if (SHELLS.test(name)) {
    for (const { body } of inputs) {
      if (body) output |= inspectList(readShell(body, POWERSHELL.test(name)), state, depth + 1);
    }
  }
  return output;
}

function inspectList(list, state, depth = 0, pipe = 0) {
  if (depth > 32) fail();
  let output = 0;
  for (const command of list) {
    const next = inspect(command, state, depth, pipe);
    if (continuesPipe(command.op)) pipe = next;
    else { pipe = 0; output |= next; }
  }
  return output;
}

try {
  ({ readShell, continuesPipe } = await import("./fetch-guard-shell.mjs"));
  ({ base, commandWords } = await import("./procs-records.mjs"));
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
