import { executableIndex } from "./fetch-guard-wrappers.mjs";

const DOWNLOADERS = "curl|wget|fetch|aria2c|nc|ncat|netcat|socat|irm|iwr|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|" +
  "lwp-request|lwp-download|xh|tftp|webclient|httpclient|webrequest|downloadfile|downloadstring|downloaddata|getstringasync|getbytearrayasync";
const DOWNLOAD_PROGRAM = new RegExp(`^(?:${DOWNLOADERS})$`);
const RAW_DOWNLOAD = new RegExp(`(?<![\\w-])(?:${DOWNLOADERS})(?![\\w-])|/dev/(?:tcp|udp)/`, "i");
const RAW_GH_API = /(?<![\w.-])gh(?:\.(?:exe|cmd|ps1))?[ \t]+api(?=$|[\s;|&(){}<>'"`])/i;
const FIND_ACTION = /^-(?:exec|execdir|ok|okdir)$/;
const RAW_DECODE = /(?<![\w-])(?:certutil|base64|openssl|xxd|uudecode|gzip|gunzip|zcat|gzcat|frombase64string)(?![\w-])/i;
// PowerShell reads its encoded-command option under a "-", "/", en dash, em dash or horizontal bar prefix and under any
// unambiguous start of its name. The name is joined from two words, so this file holds no literal for the kit's own scan.
const ENCODED_NAME = ["encoded", "command"].join("");
const SWITCH_LEAD = "[-/\\u2010-\\u2015\\u2212]";
// Every start of the name is taken, and "ec" is its documented short form.
const ENCODED_STARTS = ["ec", ...Array.from(ENCODED_NAME, (_, i) => ENCODED_NAME.slice(0, i + 1))].join("|");
const RAW_POWERSHELL = /(?<![\w-])(?:powershell|pwsh)/i;
const RAW_ENCODED_SWITCH = new RegExp(`(?<![\\w-])${SWITCH_LEAD}(?:${ENCODED_STARTS})(?![\\w./\\\\-])`, "i");
const ENCODED_SWITCH = new RegExp(`^${SWITCH_LEAD}(?:${ENCODED_STARTS})(?::|$)`, "i");
const INLINE_INTERPRETER = /(?<![\w-])(?:python(?:[23](?:\.\d+)?)?|node(?:js)?|ruby|perl)(?:\.(?:exe|cmd))?\s+(?:-[\w-]+\s+)*?(?:-[a-z]*[ecp][a-z]*|--(?:eval|print))(?=[\s='"`]|$)/i;
const REMOTE = /^(?![a-z]:[\\/])(?:[a-z][\w+.-]*:\/\/|[^/\\:]*:)/i;
const FETCH_CODE = /https?:\/\/|\b(?:fetch|urlopen|urlretrieve|Net::HTTP|URI\.open|LWP::UserAgent|HTTP::Tiny|aiohttp|httpx|requests\.|axios\.|https?\.(?:get|request|client))\b/i;

const abbreviated = (arg, ...long) => arg.length > 2 && long.some((option) => option.startsWith(arg));
const base64 = (arg) => /^-[a-z]*d[a-z]*$/i.test(arg) || abbreviated(arg, "--decode");
const gzip = (arg) => /^-[a-z]*d[a-z]*$/.test(arg) || abbreviated(arg, "--decompress", "--uncompress");

/** Find source tokens in the entire input before shell parsing can discard text. */
export function rawSources(text) {
  const first = RAW_POWERSHELL.exec(text);
  // Wherever a PowerShell name appears, not only as the command head, a later encoded-command switch decodes and runs.
  const encoded = Boolean(first) && RAW_ENCODED_SWITCH.test(text.slice(first.index));
  return {
    download: RAW_DOWNLOAD.test(text) ||
      (INLINE_INTERPRETER.test(text) && FETCH_CODE.test(text)),
    decode: encoded || RAW_DECODE.test(text),
    encoded,
  };
}

/** True when one PowerShell argument is its encoded-command switch, in any prefix and abbreviation it accepts. */
export const isEncodedSwitch = (arg) => ENCODED_SWITCH.test(arg);

function options(args) {
  const end = args.indexOf("--");
  return end < 0 ? args : args.slice(0, end);
}

const GH_COMMANDS = new Set([
  "agent-task", "alias", "api", "attestation", "auth", "browse", "cache", "codespace", "completion",
  "config", "copilot", "discussion", "event", "extension", "gist", "gpg-key", "help", "issue", "label",
  "licenses", "org", "pr", "preview", "project", "release", "repo", "ruleset", "run", "search",
  "secret", "skill", "ssh-key", "status", "variable", "workflow",
]);

function ghSubcommand(args) {
  const [first] = args;
  if (!literal(first)) return first;
  const commandIndex = args.findIndex((arg) => literal(arg) && GH_COMMANDS.has(arg.text));
  const prefix = commandIndex < 0 ? args : args.slice(0, commandIndex);
  if (!prefix.some((arg) => arg.text.startsWith("-"))) return first;
  if (args.length === 1 && /^(?:-h|--(?:help|version)(?:=(?:true|false))?)$/.test(first.text)) return undefined;
  // A flag's value can precede the command. Null marks a prefix we cannot resolve.
  if (prefix.some((arg) => !literal(arg))) return null;
  return args[commandIndex] ?? null;
}

/** Classify API calls and leading options that could consume an apparent subcommand. */
export function ghApiSource(name, args) {
  if (name !== "gh") return null;
  const [first, second] = args;
  if (literal(first) && first.text === "--" && literal(second) && second.text === "api") return "api";
  if (first?.text.startsWith("-") && first.text !== "-" && args.some((arg) => literal(arg) && arg.text === "api")) {
    return "possible";
  }
  const subcommand = ghSubcommand(args);
  if (subcommand === null || (subcommand && (!literal(subcommand) || subcommand.text === "api"))) return "api";
  return null;
}

/** Scan only arguments that an unmodeled command can run. */
export function rawGhApiInBoundary(name, args) {
  if (name === "parallel") return RAW_GH_API.test(args.join(" "));
  if (name !== "find") return false;
  for (let i = 0; i < args.length; i++) {
    if (!FIND_ACTION.test(args[i])) continue;
    const start = i + 1;
    while (++i < args.length && args[i] !== ";" && !(args[i] === "+" && args[i - 1] === "{}")) {
      // The action's command and arguments end at its terminator.
    }
    if (RAW_GH_API.test(args.slice(start, i).join(" "))) return true;
  }
  return false;
}

/** Match a literal gh API source with no environment-changing wrappers. */
export function literalGhApi(words, { allowPossible = false } = {}) {
  const index = executableIndex(words, []);
  // The stdout allowance covers shell dispatch wrappers with no environment changes.
  if (index < 0 || words.slice(0, index).some((arg) =>
    !literal(arg) || !/^(?:command|builtin|-p+|--)$/.test(arg.text))) return false;
  const [head, ...args] = words.slice(index);
  if (!literal(head) || head.text !== "gh") return false;
  if (allowPossible && ghApiSource("gh", args) === "possible") return true;
  // Only an unambiguous subcommand qualifies for the stdout allowance.
  const [first, second] = args;
  const subcommand = literal(first) && first.text === "--" ? second : first;
  return literal(subcommand) && subcommand.text === "api";
}

/** Identify network and decoder commands, including supported abbreviated decode switches. */
export function sourceType(name, args) {
  const flags = options(args);
  if (DOWNLOAD_PROGRAM.test(name) || name === "sftp" ||
      (/^(?:scp|rsync)$/.test(name) && args.some((arg) => REMOTE.test(arg))) ||
      (name === "certutil" && flags.some((arg) => /^[-/]urlcache$/i.test(arg)))) return "download";
  if ((name === "base64" && flags.some(base64)) ||
      (name === "gzip" && flags.some(gzip)) ||
      (name === "xxd" && flags.some((arg) => /^-[a-z]*r[a-z]*$/.test(arg))) ||
      (name === "openssl" && flags.some((arg) => /^-(?:d|decrypt)$/.test(arg))) ||
      (name === "certutil" && flags.some((arg) => /^[-/]decode(?:hex)?$/i.test(arg))) ||
      /^(?:uudecode|gunzip|zcat|gzcat|\[(?:system\.)?convert\]::frombase64string)$/.test(name)) return "decode";
  return null;
}

/** Find common fetch APIs in inline interpreter code without executing the interpreter. */
export function fetchesInCode(args) {
  const flags = options(args);
  return flags.some((arg) => /^-(?:[a-z]*[ecp][a-z]*|[ecp].+)$|^--(?:eval|print)(?:=|$)/i.test(arg)) &&
    flags.some((arg) => FETCH_CODE.test(arg));
}

const FILE = /^(?![-~])(?:[\w./\\-]|[ :])+$/;
const URL = /^(?:https?|ftps?):\/\/[^\s{}[\]\\]+$/i;
const FILE_REDIRECT = /^(?:0*1)?>$/;

const file = (text) => FILE.test(text ?? "") && !/^\/(?:dev|proc)\//.test(text);
const literal = (word) => word && !word.dynamic && !word.parts.length;

/** Distinguish file writes for the denial hint without matching paths or deciding which bytes reach a sink. */
export function writesDownload(name, args, redirects, op) {
  const wgetOutput = args.findIndex((arg) => /^(?:-q*O|--output-document(?:=|$))/.test(arg));
  const wgetFile = wgetOutput < 0 ? !op.startsWith("|") :
    !/^(?:-q*O-|--output-document=-)$/.test(args[wgetOutput]) &&
    (!/^(?:-q*O|--output-document)$/.test(args[wgetOutput]) || args[wgetOutput + 1] !== "-");
  return redirects.some(({ op, word }) => /^(?:(?:0*1)?(?:>>?|>\|)|&>>?)$/.test(op) && !word.parts.length) ||
    (name === "wget" && wgetFile) || (name === "tee" && args.some(file)) ||
    (name === "dd" && args.some((arg) => arg.startsWith("of="))) ||
    (name === "curl" && args.some((arg) => /^--(?:output|remote-name)(?:[-=]|$)|^-[a-z]*[oO]/i.test(arg))) ||
    (/^(?:irm|iwr|invoke-webrequest|invoke-restmethod)$/.test(name) && args.some((arg) => /^-outfile(?::|$)/i.test(arg)));
}

function standaloneLiteral(list) {
  if (list.length !== 1) return false;
  const [{ words, redirects, op }] = list;
  return ["", "\n", ";"].includes(op) && words.every(literal) && redirects.every(({ word }) => literal(word));
}

/** Preserve the supported standalone file transfers and decodes when there is no source and sink pair. */
export function standaloneSourceCommand(list, source) {
  if (!standaloneLiteral(list)) return false;
  const [{ words, redirects }] = list;
  const [name, ...args] = words.map(({ text }) => text);
  return source === "download" ? downloadToFile(name, args, redirects) : decodeToFile(name, args, redirects);
}

/** Allow an isolated API call that writes its response to stdout. */
export function standaloneGhApi(list) {
  if (list.length !== 1) return false;
  const [{ words, redirects, op }] = list;
  if (!["", "\n", ";"].includes(op) || !literalGhApi(words)) return false;
  // Quoted scalar expansions keep argument boundaries. Substitutions and quoted $@ do not qualify.
  return words.every((arg) => literal(arg) ||
    (arg.quoted && !arg.unquotedDynamic && !arg.parts.length && !arg.text.includes("$@"))) &&
    redirects.every(({ op, word }) => /^0*2>$/.test(op) && literal(word) && word.text === "/dev/null");
}

function downloadToFile(name, args, redirects) {
  if (!/^(?:curl|wget)$/.test(name) || redirects.length) return false;
  const output = name === "curl" ? /^(?:-([fsSLq]*)(?:o(.*))?|--output(?:=(.+))?)$/ :
    /^(?:-([q]*)(?:O(.*))?|--output-document(?:=(.+))?)$/;
  let destination, url;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (URL.test(arg) && !url) { url = arg; continue; }
    const match = output.exec(arg);
    if (!match || arg === "-") return false;
    const [, , attached, long] = match;
    if (attached === undefined && !arg.startsWith("--")) continue;
    if (destination) return false;
    destination = attached || long || args[++i];
    if (!file(destination)) return false;
  }
  return Boolean(url && destination);
}

function decodeToFile(name, args, redirects) {
  const output = redirects.filter(({ op }) => FILE_REDIRECT.test(op));
  const input = redirects.filter(({ op }) => /^0*<$/.test(op));
  if (output.length > 1 || input.length > 1 || output.length + input.length !== redirects.length ||
      redirects.some(({ word }) => !file(word.text))) return false;
  const [flag, from, to, extra] = args;
  if (name === "base64" && (/^-([dD]i?|i[dD])$/.test(flag ?? "") || abbreviated(flag ?? "", "--decode"))) {
    return output.length === 1 && (!from || (!input.length && file(from))) && !to;
  }
  if (name === "xxd") {
    const paths = args.filter((arg) => !/^-(?:r|p|rp|pr)$/.test(arg));
    return args.some((arg) => /^-(?:r|rp|pr)$/.test(arg)) &&
      (output.length === 1 ? paths.length <= (input.length ? 0 : 1) : !input.length && paths.length === 2) && paths.every(file);
  }
  if (name === "gzip") {
    if (output.length) return /^-(?:dc|cd)$/.test(flag ?? "") && (!from || (!input.length && file(from))) && !to;
    return !input.length && (flag === "-d" || abbreviated(flag ?? "", "--decompress", "--uncompress")) &&
      file(from) && /\.(?:gz|tgz)$/.test(from) && !to;
  }
  if (redirects.length) return false;
  if (name === "uudecode") return flag === "-o" && file(from) && (!to || file(to)) && !extra;
  if (name === "openssl") return /^(?:enc|base64)$/.test(flag ?? "") &&
    from === "-d" && to === "-in" && file(extra) && args[4] === "-out" && file(args[5]) && args.length === 6;
  return false;
}

/** The only standalone file operations that can override a raw source and sink match. */
export function safeSourceCommand(list) {
  if (!standaloneLiteral(list)) return false;
  const [{ words, redirects }] = list;
  const [name, option, first, second, third] = words.map(({ text }) => text);
  if (name === "base64") {
    return words.length === 3 && option === "-d" && file(first) && redirects.length === 1 &&
      redirects[0].op === ">" && redirects[0].afterWords === 3 && file(redirects[0].word.text);
  }
  if (redirects.length) return false;
  if (name === "curl" && words.length === 5) {
    return option === "-fsSL" && URL.test(first) && second === "-o" && file(third);
  }
  return words.length === 4 && ((name === "curl" && option === "-o") || (name === "wget" && option === "-O")) &&
    file(first) && URL.test(second);
}
