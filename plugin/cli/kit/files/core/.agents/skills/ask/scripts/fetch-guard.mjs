// PreToolUse for Bash. The proposed command is data: never execute it or print it.
import { readSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import { safeFetchOutput } from "./fetch-guard-filters.mjs";
import { readShell } from "./fetch-guard-shell.mjs";
import { cloneTarget, couldReadCurlConfig, fetchesInCode, githubTextArguments, rawSources, runsClone, safeSourceCommand, scpDirection, sourceType, standaloneSourceCommand, writesDownload } from "./fetch-guard-sources.mjs";
import { executableIndex, program, shellOptions } from "./fetch-guard-wrappers.mjs";

const COMMAND_LIMIT = 64 * 1024;
const INPUT_LIMIT = 4 * COMMAND_LIMIT;
const SHELLS = /^(?:sh|bash|zsh|dash|ash|hush|ksh\d*|mksh|fish|csh|tcsh|pwsh|powershell|cmd)$/;
const POWERSHELL = /^(?:pwsh|powershell)$/;
const EXPRESSIONS = /^(?:eval|iex|invoke-expression)$/;
const INTERPRETERS = /^(?:node(?:js)?|python(?:[23](?:\.\d+)?)?|py|perl|ruby|php|lua(?:jit)?|deno|bun|tsx|ts-node|awk|gawk|mawk|nawk)$/;
const SINKS = /^(?:source|\.|&|chmod|exec|xargs)$/;
const RAW_SINK = /(?<![\w-])(?:sh|bash|zsh|dash|ksh\d*|fish|pwsh|powershell|python(?:[23](?:\.\d+)?)?|node(?:js)?|ruby|perl|php|source|eval|exec|iex|invoke-expression|chmod|xargs)(?![\w-])/i;
const DOT_SINK = /(?:^|[\s=;|&(){}<>'"`])\.(?=$|[\s;|&(){}<>'"`])/;
const GIT_METADATA_PATH = /(?:^|[\\/])(?:\.git(?=[\\/]|$)|(?:FETCH_HEAD|ORIG_HEAD)$)/i;
const GIT_HEAD_TEXT = /FETCH_HEAD|ORIG_HEAD/i;
// Execution text can place a path next to quotes, assignments or shell operators.
const GIT_METADATA_CODE = /(?:^|[\\/\s"'`=()[\]{}:;,|&<>])\.git(?=$|[\\/\s"'`=()[\]{}:;,|&<>])/i;
const GIT_METADATA_STRING = /(["'`])(?:[^"'`\r\n]*[\\/])?\.git(?=[\\/]|\1)/i;
const GIT_METADATA_NAMES = [".git", "fetch_head", "orig_head"];
const GIT_VALUE_OPTION = /^(?:-[Cc]$|--(?:git-dir|work-tree|namespace|config-env|super-prefix)(?==|$))/;
const GIT_GLOBAL_FLAG = /^(?:-[pP]|--(?:paginate|no-pager|bare|no-replace-objects|no-optional-locks|no-lazy-fetch|literal-pathspecs|glob-pathspecs|noglob-pathspecs|icase-pathspecs))$/;
const ATTACHED_VALUE = /^(?:--[\w-]+=|-[a-z])/i;
const NODE_PRELOAD = /^(?:-r|--(?:require|import)(?:=|$))/;
const AWK = /^(?:awk|gawk|mawk|nawk)$/;
const SHORT_OPTION_PREFIX = /^-[a-z0-9]+(?=\.git)/i;
const GLOB_NAME = /[*?{]|\[.+\]/;
const ENV_SINK = /(?<![\w-])env['"]?\s+['"]?-S(?=$|[\s'"`])/;
const HINTS = {
  "download-to-shell": "Download to a file and inspect it first.",
  "decode-to-shell": "Decode to a file and inspect it first.",
  "download-then-run": "Download and inspect the file before running it.",
  "curl-startup-config": "Put -q (or --disable) first after curl to skip its startup config.",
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

const CURL_CONFIG_ASSIGNMENT = process.platform === "win32"
  ? /^(CURL_HOME|XDG_CONFIG_HOME|HOME|USERPROFILE|APPDATA)=/
  : /^(CURL_HOME|XDG_CONFIG_HOME|HOME)=/;

function configuredCurl(list, command, text, workdir, reliableWords) {
  const [stage, ...rest] = list;
  if (!stage) return null;
  const assignments = {};
  let commandIndex = 0;
  for (const token of stage.words) {
    if (typeof command !== "string" || token.powershell || token.parts.length) break;
    const raw = text.slice(token.span.start, token.span.end);
    const match = CURL_CONFIG_ASSIGNMENT.exec(raw);
    if (!match) break;
    assignments[match[1]] = token.dynamic || /(?:^|:)~/.test(raw.slice(match[0].length))
      ? null : token.text.slice(match[0].length);
    commandIndex++;
  }
  const commandWords = stage.words.slice(commandIndex);
  const [head, first, ...args] = commandWords;
  if (head?.text !== "curl" || !literal(head)) return null;
  const disabled = reliableWords && first && literal(first) && (first.text === "-q" || first.text === "--disable");
  // Unresolved paths can trigger a denial, but only literal assignments can qualify for an allowance.
  if (disabled && Object.values(assignments).includes(null)) return null;
  const cwd = !workdir ? process.cwd() : isAbsolute(workdir) ? workdir : `${process.cwd()}${sep}${workdir}`;
  if (!couldReadCurlConfig(cwd, assignments)) return null;
  // Only use these words when a config is possible. In its absence, keep the original transfer policy.
  const words = disabled ? [head, ...args] : commandWords;
  return { list: [{ ...stage, words }, ...rest], rule: disabled ? null : "curl-startup-config" };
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

function metadataExpansion({ text, expansions = [], parts, tilde }, start = 0) {
  if (tilde || parts.length) return true;
  if (!expansions.length) return false;
  let index = 0;
  while (expansions[index]?.at < start) index++;
  for (const component of text.slice(start).split(/[\\/]/)) {
    const end = start + component.length;
    const first = expansions[index]?.at;
    if (first < end) {
      const prefix = text.slice(start, first).toLowerCase();
      if (GIT_METADATA_NAMES.some((name) => name.startsWith(prefix))) return true;
    }
    while (expansions[index]?.at < end) index++;
    start = end + 1;
  }
  return false;
}

function riskyScriptExpansion({ args, redirects }) {
  let options = true;
  for (const arg of args) {
    if (arg.text === "--" && literal(arg)) options = false;
    // Attached option values start their own paths, just like separate operands.
    const start = (options && ATTACHED_VALUE.exec(arg.text)?.[0].length) || 0;
    if (metadataExpansion(arg, start)) return true;
  }
  return redirects.some(({ word, body }) => body === undefined ? metadataExpansion(word) : !literal(word));
}

function riskyPullCode({ name, args, script }) {
  if (script && metadataExpansion(script)) return true;
  if (name !== "node" && name !== "nodejs") return false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.text.startsWith("-") || arg.text === "--" || arg.text === "-") break;
    const start = NODE_PRELOAD.exec(arg.text)?.[0].length;
    if (!start) continue;
    if (start < arg.text.length) {
      if (metadataExpansion(arg, start)) return true;
    } else if (args[++i] && metadataExpansion(args[i])) return true;
  }
  return false;
}

// The index of Git's subcommand word after its global options, or -1 when it can't be read.
function gitSubcommand(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (GIT_VALUE_OPTION.test(arg.text)) {
      if (!arg.text.includes("=")) i++;
    } else if (!GIT_GLOBAL_FLAG.test(arg.text) || !literal(arg)) return literal(arg) ? i : -1;
  }
  return -1;
}

const gitMetadataOperand = (text) => GIT_METADATA_PATH.test(text) || GIT_HEAD_TEXT.test(text) || GIT_METADATA_STRING.test(text);

function literalGitMetadata(args, redirects) {
  let options = true;
  for (const arg of args) {
    if (arg.text === "--" && literal(arg)) options = false;
    const start = (options && ATTACHED_VALUE.exec(arg.text)?.[0].length) || 0;
    if (gitMetadataOperand(arg.text) || (start && gitMetadataOperand(arg.text.slice(start)))) return true;
  }
  return redirects.some(({ op, word, body }) => gitMetadataOperand(word.text) ||
    (op.endsWith("<<<") && GIT_METADATA_CODE.test(word.text)) ||
    (body && (GIT_METADATA_CODE.test(body) || GIT_HEAD_TEXT.test(body))));
}

function interpreterOptions(name, args) {
  // Deno puts the subcommand before inline code and its options.
  if (name === "deno") return args;
  const [first] = args;
  if (!first) return [];
  const operandIndex = first.text === "--" ? 1 : 0;
  // Any option may take a value, so a later bare word cannot reliably mark the script operand.
  if (!literal(first) || (operandIndex === 0 && first.text !== "-" && first.text.startsWith("-"))) return args;
  // awk takes program text as its first operand when no option supplied a program.
  return AWK.test(name) ? args.slice(operandIndex, operandIndex + 1) : [];
}

function gitMetadataCodeArg({ text }) {
  if (GIT_METADATA_CODE.test(text)) return true;
  // An attached value can begin immediately after a bundled short option.
  const prefix = SHORT_OPTION_PREFIX.exec(text)?.[0];
  return Boolean(prefix && GIT_METADATA_CODE.test(text.slice(prefix.length)));
}

function inspectScripts(name, args, redirects, state, depth) {
  const shell = SHELLS.test(name);
  const interpreter = INTERPRETERS.test(name);
  const source = name === "." || name === "source";
  const ps = POWERSHELL.test(name) || /^(?:iex|invoke-expression)$/.test(name);
  if ((shell || interpreter || source) && literalGitMetadata(args, redirects)) {
    state.gitMetadataExecution = true;
    return;
  }
  const { code, encoded, script, optionEnd } = shell ? shellOptions(name, args) : { code: EXPRESSIONS.test(name) ? args : null };
  const metadataInOptions = shell
    ? args.slice(0, optionEnd).some(({ text }) => GIT_METADATA_CODE.test(text))
    : interpreter && interpreterOptions(name, args).some(gitMetadataCodeArg);
  if (metadataInOptions) {
    state.gitMetadataExecution = true;
    return;
  }
  if (shell || interpreter || source) state.scriptInputs.push({ name, args, redirects, script });
  if (encoded) state.decode = true;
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

function inspect(command, state, depth, standalone) {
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
  const at = name === "git" && literal(head) ? gitSubcommand(args) : -1;
  const update = /^(?:fetch|pull)$/.test(args[at]?.text) ? args[at] : undefined;
  if (args[at]?.text === "clone") state.clones.push(cloneTarget(args.slice(at + 1)));
  // A subcommand set at run time may be clone, so fail closed beside a run step.
  else if (name === "git" && at < 0 && args.some((arg) => !literal(arg))) state.clones.push(null);
  state.gitFetch ||= update?.text === "fetch";
  state.gitPull ||= update?.text === "pull";
  // Only omit the parsed Git subcommand. A separate fetch command or quoted script still needs the raw scan.
  if (head?.text === "git" && update === args[0] && update?.text === "fetch") omitRaw(state, update);
  if (head?.text === "gh" && literal(head)) {
    for (const token of githubTextArguments(args)) omitRaw(state, token);
  }
  const source = sourceType(name, texts);
  const copy = inspectTransfer(head, name, args, texts, command, state, standalone);
  const interpreter = INTERPRETERS.test(name);
  if (copy) state.copy = true;
  else if (source === "download" || source === "run" || (interpreter && fetchesInCode(texts))) state.download = true;
  if (source === "decode") state.decode = true;
  if (source === "fetch") state.fetch = true;
  const namedSink = SHELLS.test(name) || interpreter || EXPRESSIONS.test(name) || source === "run" ||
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

function inspectTransfer(head, name, args, texts, command, state, standalone) {
  if (head?.text !== name || !literal(head)) return false;
  if (name !== "scp" || command.redirects.length || command.op.startsWith("|") ||
      !args.every((arg) => literal(arg) && !arg.tilde)) return false;
  const direction = scpDirection(texts);
  if (direction !== "outbound" && !(direction === "inbound" && standalone)) return false;
  for (const arg of args) omitRaw(state, arg);
  return true;
}

function inspectList(list, state, depth = 0) {
  if (depth > 32) fail();
  const standalone = depth === 0 && list.length === 1 && ["", "\n", ";"].includes(list[0].op);
  for (const command of list) inspect(command, state, depth, standalone);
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
  const fetch = found.some((view) => view.fetch || view.runs);
  const rawExecution = found.some((view) => view.encoded || view.runs) ||
    views.some((view) => RAW_SINK.test(view) || ENV_SINK.test(view));
  const rawSink = rawExecution || views.some((view) => DOT_SINK.test(view));
  return { download, decode, fetch, rawExecution, rawSink, views };
}

function check(command, workdir) {
  const text = checkedText(Array.isArray(command) ? command.join("\n") : command);
  // The legacy reader treats carriage returns as whitespace, but Bash can read them as part of a word.
  const allowNewSyntax = !text.includes("\r");
  const parsed = parsedCommand(command, allowNewSyntax);
  const startup = configuredCurl(parsed.list, command, text, workdir, allowNewSyntax || Array.isArray(command));
  const list = startup?.list ?? parsed.list;
  const curlRule = startup?.rule ?? null;
  if (!parsed.sawComment && safeSourceCommand(list)) return curlRule;

  const state = {
    download: false, decode: false, fetch: false, copy: false, sink: false, namedSink: false, unreadableNames: 0,
    writesFile: false, unreadableScript: false, control: false, gitMetadataExecution: false, gitFetch: false, gitPull: false,
    allowControls: allowNewSyntax, text, omissions: [], scriptInputs: [], clones: [],
  };
  inspectList(parsed.list, state);
  if (state.gitMetadataExecution) return "git-metadata-execution";
  // Keep the raw scan for comments and executable text outside the proven argument positions.
  const { download, decode, fetch, rawExecution, rawSink, views } = rawEvidence(text, allowNewSyntax ? state.omissions : []);
  // Only a proven literal pipeline can disambiguate filter code such as jq's dot.
  if (allowNewSyntax && !parsed.sawComment && !rawExecution && typeof command === "string" && !text.trimEnd().includes("\n") &&
      safeFetchOutput(list)) return curlRule;
  const sink = rawSink || state.sink;
  if (state.control && (state.download || state.decode || state.copy || state.unreadableNames ||
      (sink && (download || decode)))) return "cannot-parse";
  // Two unreadable program names, or one beside a named sink, may be a download piped to a shell.
  if (state.unreadableNames > 1 || (state.unreadableNames && (rawSink || state.namedSink))) return "download-to-shell";
  if (sink && (download || state.download)) return state.writesFile ? "download-then-run" : "download-to-shell";
  if (sink && (decode || state.decode)) return "decode-to-shell";
  // Checked after the older sources, so a line they already deny keeps its rule.
  if (sink && (fetch || state.fetch)) return state.writesFile ? "download-then-run" : "download-to-shell";
  if (runsClone(views, state.clones, sink)) return "download-then-run";
  if (state.unreadableScript) return "cannot-parse";
  if (state.gitFetch && state.scriptInputs.some(riskyScriptExpansion)) return "git-metadata-execution";
  // Keep the existing pull denials for expanded shell script paths and Node preloads.
  if (state.gitPull && state.scriptInputs.some(riskyPullCode)) return "git-metadata-execution";
  const source = state.download ? "download" : state.decode ? "decode" : null;
  return source && !standaloneSourceCommand(list, source) ? "cannot-parse" : curlRule;
}

let rule;
try {
  const call = readCall();
  const command = readCommand(call);
  const workdir = [call.tool_input.workdir, call.cwd].find((value) => typeof value === "string" && value);
  rule = check(command, workdir);
} catch {
  rule = "cannot-parse";
}
if (rule) {
  process.stderr.write(`blocked ${rule}: ${HINTS[rule]}\n`);
  process.exitCode = 2;
}
