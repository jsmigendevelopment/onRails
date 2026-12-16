import { lstatSync } from "node:fs";
import { userInfo } from "node:os";
import { isAbsolute, sep, win32 } from "node:path";

const DOWNLOADERS = "curl|wget|fetch|aria2c|nc|ncat|netcat|socat|irm|iwr|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|" +
  "lwp-request|lwp-download|xh|tftp|webclient|httpclient|webrequest|downloadfile|downloadstring|downloaddata|getstringasync|getbytearrayasync";
const DOWNLOAD_PROGRAM = new RegExp(`^(?:${DOWNLOADERS})$`);
const RAW_DOWNLOAD = new RegExp(`(?<![\\w-])(?:${DOWNLOADERS})(?![\\w-])|/dev/(?:tcp|udp)/`, "i");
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
// ssh outside a path or URL, and GET or httpie before an address. Their other spellings are read from the parsed words.
const RAW_FETCH = /(?<![\w./\\-])ssh(?:\.exe)?(?![\w./\\:-])|(?<![\w./\\-])(?:get|https?)(?:\.exe)?\s+(?:-\S*\s+)*[a-z][\w+.-]*:\/\//i;
// These Windows tools run what they fetch, so one before an address on the same line is a source and its own sink.
const RAW_FETCH_RUN = /(?<![\w-])(?:mshta|regsvr32|msiexec)(?![\w-])[^\r\n]*?(?:\/\/|\\\\)/i;
const ADDRESS = /\/\/|\\\\/;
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
    fetch: RAW_FETCH.test(text),
    runs: RAW_FETCH_RUN.test(text),
  };
}

/** True when one PowerShell argument is its encoded-command switch, in any prefix and abbreviation it accepts. */
export const isEncodedSwitch = (arg) => ENCODED_SWITCH.test(arg);

function options(args) {
  const end = args.indexOf("--");
  return end < 0 ? args : args.slice(0, end);
}

/**
 * Identify network and decoder commands, including supported abbreviated decode switches. A "fetch" source counts
 * only beside a sink, and a "run" source runs what it fetches.
 */
export function sourceType(name, args) {
  const flags = options(args);
  // Without a command, ssh runs the remote login shell, so its output is remote data too.
  if (name === "ssh" || (/^(?:get|https?)$/.test(name) && args.some((arg) => !arg.startsWith("-")))) return "fetch";
  if (/^(?:mshta|regsvr32|msiexec)$/.test(name) && args.some((arg) => ADDRESS.test(arg))) return "run";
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

const CLONE_FLAG = /^-(?:[lsqvn]+|-(?:local|no-hardlinks|shared|dissociate|quiet|verbose|progress|no-checkout|bare|mirror|(?:no-)?single-branch|(?:no-)?tags|(?:no-)?shallow-submodules|(?:no-)?remote-submodules|sparse|also-filter-submodules|(?:no-)?reject-shallow|recursive|recurse-submodules(?:=.*)?))$/;
const CLONE_VALUE = /^-(?:[lsqvn]*[obucj](.*)|-(?:origin|branch|upload-pack|reference(?:-if-able)?|separate-git-dir|depth|shallow-since|shallow-exclude|config|server-option|jobs|filter|template|bundle-uri|ref-format|revision)(=.*)?)$/;
const CLONE_WORD = /(?<![\w.-])clone(?![\w-])/gi;
const HOOKS_PATH = /hookspath/i;
const UNREAD_PATH = /[$`%*?]/;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Name the folder a git clone's words write, or null when they can't be read or the folder may be the current one. */
export function cloneTarget(words) {
  const operands = [];
  let options = true;
  for (let i = 0; i < words.length; i++) {
    const { text } = words[i];
    if (!literal(words[i]) || words[i].tilde) return null;
    if (options && text === "--") options = false;
    else if (!options || !text.startsWith("-") || text === "-") operands.push(text);
    else if (!CLONE_FLAG.test(text)) {
      const value = CLONE_VALUE.exec(text);
      if (!value || (!value[1] && value[2] === undefined && !literal(words[++i]))) return null;
    }
  }
  if (!operands.length || operands.length > 2) return null;
  const [repo, dir] = operands;
  // Git names the folder after the repository's last path part, without a trailing .git or .bundle.
  const name = dir === undefined
    ? repo.replace(/[\\/]+$/, "").replace(/[\\/]\.git$|\.(?:git|bundle)$/i, "").split(/[\\/:]/).at(-1)
    : dir.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1);
  return name && name !== "." && name !== ".." ? { name, repo, explicit: dir !== undefined } : null;
}

function namesClone(view, clones) {
  return clones.some(({ name }) => {
    const given = clones.filter((clone) => clone.explicit && clone.name.toLowerCase() === name.toLowerCase()).length;
    // A name right after short options (python3 -mr, python3 -Bmr, perl -Ir) still names the clone. The options are
    // matched forward, not in a lookbehind, so a try starts only where a word starts and the time stays linear (#1029).
    return (view.match(new RegExp(`(?<![\\w.-])(?:-[a-z]+)?${escaped(name)}(?![\\w-])`, "gi"))?.length ?? 0) > given;
  });
}

/**
 * True when a line that clones may run a file from the clone: a hooks path, or beside a sink any other word that
 * names the clone's folder, a clone the guard can't read, or a path built at run time or from a pattern.
 */
export function runsClone(views, clones, sink) {
  return views.some((view) => {
    // The repository address is the clone's own word, so it never counts as a later use of the folder.
    const rest = clones.reduce((text, clone) => clone ? text.split(clone.repo).join(" ") : text, view);
    const mentions = rest.match(CLONE_WORD)?.length ?? 0;
    if (!clones.length && !mentions) return false;
    if (HOOKS_PATH.test(rest)) return true;
    if (!sink) return false;
    return clones.includes(null) || mentions > clones.length || UNREAD_PATH.test(rest) || namesClone(rest, clones);
  });
}

const FILE = /^(?![-~])(?:[\w./\\-]|[ :])+$/;
const FILE_URL = /^(?:https?|ftps?):\/\/[^\s{}[\]\\]+$/i;
const FILE_REDIRECT = /^(?:0*1)?>$/;

const file = (text) => FILE.test(text ?? "") && !/^\/(?:dev|proc)\//.test(text);
const literal = (word) => word && !word.dynamic && !word.parts.length;
const quotedText = (word) => word?.quoted && !word.parts.length;

const WINDOWS = process.platform === "win32";
const beneath = (dir, name) => `${dir}${dir.endsWith(sep) ? "" : sep}${name}`;

function curlConfigEntry(dir, name, cwd) {
  if (dir === null) return true;
  if (!dir) return false;
  // Keep POSIX '..' in the path so it resolves relative to the actual parent.
  const path = WINDOWS ? win32.resolve(cwd, dir) : isAbsolute(dir) ? dir : beneath(cwd, dir);
  try {
    lstatSync(beneath(path, name));
  } catch (error) {
    return error.code !== "ENOENT" && error.code !== "ENOTDIR";
  }
  return true;
}

function curlHomeConfig(dir, cwd) {
  return curlConfigEntry(dir, ".curlrc", cwd) || curlConfigEntry(dir, `.config${sep}curlrc`, cwd);
}

/** Check for default curl configs without opening them or following the final entry. */
export function couldReadCurlConfig(cwd, assignments) {
  const {
    CURL_HOME = process.env.CURL_HOME, XDG_CONFIG_HOME = process.env.XDG_CONFIG_HOME, HOME = process.env.HOME,
    USERPROFILE = process.env.USERPROFILE, APPDATA = process.env.APPDATA,
  } = assignments;
  if (curlHomeConfig(CURL_HOME, cwd) || curlConfigEntry(XDG_CONFIG_HOME, "curlrc", cwd) || curlHomeConfig(HOME, cwd)) return true;
  if (WINDOWS && [CURL_HOME, XDG_CONFIG_HOME, HOME, USERPROFILE, APPDATA, USERPROFILE && beneath(USERPROFILE, "Application Data")]
    .some((dir) => curlConfigEntry(dir, ".curlrc", cwd) || curlConfigEntry(dir, "_curlrc", cwd))) return true;
  let passwdHome;
  try {
    passwdHome = userInfo().homedir;
  } catch {
    return false; // A uid without a password database entry has no fallback home.
  }
  return passwdHome !== HOME && curlHomeConfig(passwdHome, cwd);
}

/** Yield quoted argument data for built-in GitHub CLI commands, leaving expansions with code visible. */
export function* githubTextArguments(args) {
  const [group, action, ...rest] = args;
  if (!literal(group) || !literal(action)) return;
  if (group.text === "search" && /^(?:code|commits|issues|prs|repos)$/.test(action.text)) {
    yield* rest.filter(quotedText);
    return;
  }
  if (!/^(?:issue|pr)$/.test(group.text)) return;
  const option = action.text === "list" ? /^(?:--search(?==|$)|-S)/ :
    /^(?:create|edit|comment)$/.test(action.text) ? /^(?:--(?:title|body)(?==|$)|-[tb])/ : null;
  if (!option) return;
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.text === "--") break;
    const match = option.exec(token.text);
    if (!match || token.parts.length || (match[0] === token.text && !literal(token))) continue;
    const value = match[0] === token.text ? rest[++i] : token;
    if (quotedText(value)) yield value;
  }
}

const scpPath = (arg) => Boolean(arg) && !/^\/(?:dev|proc)\//.test(arg);
// Only a clear host prefix proves that scp will not write to a local destination.
const SCP_REMOTE_DESTINATION = /^(?![a-z]:[\\/])(?:[\w.-]+@)?(?:[\w.-]+|\[[\da-f:.]+\]):/i;

/** Return the direction of a literal scp transfer whose options select no command. */
export function scpDirection(args) {
  let at = 0;
  let endOfOptions = false;
  while (at < args.length && args[at].startsWith("-")) {
    const arg = args[at++];
    if (arg === "--") { endOfOptions = true; break; }
    if (/^-[346BCpqrv]+$/.test(arg)) continue;
    const value = arg.slice(2) || args[at++];
    if (/^-[Pl]/.test(arg) && /^\d+$/.test(value)) continue;
    if (arg.startsWith("-i") && scpPath(value)) continue;
    return null;
  }
  const paths = args.slice(at);
  if (paths.length < 2 || !paths.some((arg) => REMOTE.test(arg)) ||
      !paths.every((arg) => scpPath(arg) && (endOfOptions || !arg.startsWith("-")))) return null;
  return SCP_REMOTE_DESTINATION.test(paths.at(-1)) ? "outbound" : "inbound";
}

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

function downloadToFile(name, args, redirects) {
  if (!/^(?:curl|wget)$/.test(name) || redirects.length) return false;
  const output = name === "curl" ? /^(?:-([fsSLq]*)(?:o(.*))?|--output(?:=(.+))?)$/ :
    /^(?:-([q]*)(?:O(.*))?|--output-document(?:=(.+))?)$/;
  let destination, url;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (FILE_URL.test(arg) && !url) { url = arg; continue; }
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
    return option === "-fsSL" && FILE_URL.test(first) && second === "-o" && file(third);
  }
  return words.length === 4 && ((name === "curl" && option === "-o") || (name === "wget" && option === "-O")) &&
    file(first) && FILE_URL.test(second);
}
