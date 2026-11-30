// Options that select a command from a string (for example env -S) are intentionally
// absent. The guard cannot identify the command or its arguments in those forms.
import { isEncodedSwitch } from "./fetch-guard-sources.mjs";

const WRAPPERS = {
  env: {
    flags: "i0v", longFlags: "ignore-environment null debug list-signal-handling",
    values: "uC", longValues: "unset chdir argv0", longOptional: "block-signal default-signal ignore-signal",
  },
  sudo: {
    flags: "AbEHiknPS",
    longFlags: "askpass background close-from-override set-home login reset-timestamp non-interactive preserve-groups stdin",
    longOptional: "preserve-env",
    values: "CDghpRrTtu",
    longValues: "close-from chdir group host prompt chroot role command-timeout type user",
  },
  xargs: {
    flags: "0oprtx", longFlags: "null open-tty interactive no-run-if-empty verbose exit",
    values: "aEdILnPs", longValues: "arg-file delimiter max-lines max-args max-procs max-chars process-slot-var",
    optional: "eil", longOptional: "eof replace",
  },
  nice: { values: "n", longValues: "adjustment" },
  nohup: {},
  timeout: { longFlags: "foreground preserve-status verbose", values: "ks", longValues: "kill-after signal", flags: "v" },
  stdbuf: { values: "ioe", longValues: "input output error" },
  command: { flags: "p" },
  exec: { flags: "cl", values: "a" },
  busybox: {},
  builtin: {},
  doas: { flags: "nLs", values: "uC" },
  ionice: { flags: "t", values: "cnpPu" },
  setsid: { flags: "cfw", longFlags: "ctty fork wait" },
  time: { flags: "p" },
};

const ASSIGN = /^[a-z_]\w*=/i;
const DURATION = /^(?:\d+(?:\.\d*)?|\.\d+)[smhd]?$/;

/** Match the invoked program across relative paths and common executable extensions. */
export const program = (text = "") => text.split(/[\\/]/).at(-1).replace(/\.(?:cmd|exe|ps1)$/i, "").toLowerCase();

function longOption(text, { longValues = "", longFlags = "", longOptional = "" }) {
  const eq = text.indexOf("=");
  const name = text.slice(2, eq < 0 ? undefined : eq);
  if (!name) return 0;
  if (longValues.split(" ").includes(name)) return eq < 0 ? 2 : 1;
  if (longOptional.split(" ").includes(name)) return 1;
  if (eq < 0 && longFlags.split(" ").includes(name)) return 1;
  return 0;
}

function shortOption(text, { flags = "", values = "", optional = "" }) {
  for (let i = 1; i < text.length; i++) {
    if (values.includes(text[i])) return i + 1 === text.length ? 2 : 1;
    if (optional.includes(text[i])) return 1;
    if (!flags.includes(text[i])) return 0;
  }
  return 1;
}

function afterOptions(tokens, start, name) {
  const spec = WRAPPERS[name];
  let at = start;
  while (at < tokens.length) {
    const { text, dynamic, parts } = tokens[at];
    if (text === "--") return at + 1;
    if (name === "env" && text === "-") { at++; continue; }
    if (name === "nice" && /^-\d+$/.test(text)) { at++; continue; }
    if (!text.startsWith("-") || text === "-") break;
    if (dynamic || parts.length) return -1;
    const count = text.startsWith("--") ? longOption(text, spec) : shortOption(text, spec);
    if (!count || at + count > tokens.length) return -1;
    at += count;
  }
  return at;
}

/** Return the executable's word index and report the wrappers encountered, or -1 for unsupported options. */
export function executableIndex(tokens, wrappers) {
  let at = 0;
  while (at < tokens.length) {
    const token = tokens[at];
    const name = program(token.text);
    if (ASSIGN.test(token.text) || (!token.quoted && token.text === "!")) {
      at++;
      continue;
    }
    if (token.dynamic || token.parts.length || !Object.hasOwn(WRAPPERS, name)) return at;
    wrappers.push(token);
    at = afterOptions(tokens, at + 1, name);
    if (at < 0) return -1;
    if (name === "env" || name === "sudo") {
      while (ASSIGN.test(tokens[at]?.text ?? "")) at++;
    }
    if (name === "timeout") {
      if (!DURATION.test(tokens[at]?.text ?? "")) return -1;
      at++;
    }
  }
  return at;
}

const literal = (token) => !token.dynamic && !token.parts.length;
const word = (text) => ({ text, parts: [], dynamic: false, quoted: true });
const unreadable = () => { throw new Error("Unsupported shell options"); };

const PS_VALUES = /^-(?:executionpolicy|ep|inputformat|outputformat|version|workingdirectory|windowstyle|configurationname|settingsfile)$/;
const PS_COMMAND = /^-(?:c|co|com|comm|comma|comman|command|commandwithargs|cwa)(?::|$)/;
const PS_FLAGS = /^-(?:nologo|nol|noprofile|nop|noninteractive|noni|noexit|noe|sta|mta|login|interactive|help|h|\?|v|version)$/;
const SHELL_FLAGS = /^[+-][abcefhiklmnoprstuvxBDEHNPTO]+$/;
const SHELL_LONG_FLAGS = /^--(?:debugger|dump-po-strings|dump-strings|help|login|noprofile|norc|posix|restricted|verbose|version|no-config|no-execute|interactive|private)$/;

// PowerShell reads a switch under a "-", en dash, em dash or horizontal bar, and on Windows under a "/" too.
const PS_DASH = /^[\u2010-\u2015\u2212]/;
const PS_SLASH_SWITCH = /^\/[a-z?]+(?::|$)/i;
const POWERSHELL = /^(?:pwsh|powershell)$/;

function powershellOptions(args) {
  let changesDirectory = false;
  for (let i = 0; i < args.length; i++) {
    const given = args[i].text;
    // A path such as /tmp/x.ps1 is a script file, not a switch.
    if (given.startsWith("/") && !PS_SLASH_SWITCH.test(given)) return { targets: [args[i]], opaque: changesDirectory };
    const text = given.replace(PS_DASH, "-").replace(/^\//, "-").toLowerCase();
    if (!text.startsWith("-")) return { targets: [args[i]], opaque: changesDirectory };
    if (text === "--" || /^-(?:f|file)$/.test(text)) return { targets: args.slice(i + 1, i + 2), opaque: changesDirectory };
    if (text === "-") return {};
    if (!literal(args[i])) unreadable();
    if (isEncodedSwitch(given)) return { encoded: true };
    if (PS_COMMAND.test(text)) {
      const colon = text.indexOf(":");
      const code = colon >= 0 ? [word(args[i].text.slice(colon + 1)), ...args.slice(i + 1)] : args.slice(i + 1);
      return { code, opaque: changesDirectory };
    }
    if (PS_FLAGS.test(text)) continue;
    if (!PS_VALUES.test(text) || !args[++i]) unreadable();
    if (text === "-workingdirectory") changesDirectory = true;
  }
  return {};
}

/** Read a shell invocation's code and script operands before its data arguments. */
export function shellOptions(name, args) {
  if (POWERSHELL.test(name)) return powershellOptions(args);
  let wantsCode = false;
  let readsStdin = false;
  const targets = [];
  let at = 0;
  for (; at < args.length; at++) {
    const { text } = args[at];
    if (name === "cmd" && /^\/[ck]$/i.test(text)) return { code: args.slice(at + 1) };
    if (name === "cmd" && /^\/(?:[asqud]|[efv]:(?:on|off))$/i.test(text)) continue;
    if (text === "--") { at++; break; }
    if (text === "-" || !/^[+-]/.test(text)) break;
    if (!literal(args[at])) unreadable();
    if (/^--(?:rcfile|init-file|startup-file)(?:=.+)?$/.test(text)) {
      const eq = text.indexOf("=");
      if (eq >= 0) targets.push({ ...args[at], text: text.slice(eq + 1) });
      else if (args[++at]) targets.push(args[at]);
      else unreadable();
      continue;
    }
    if (text === "--command") return { code: args.slice(at + 1, at + 2), targets };
    if (SHELL_LONG_FLAGS.test(text)) continue;
    if (!SHELL_FLAGS.test(text)) unreadable();
    if (text[0] === "-" && text.includes("c")) wantsCode = true;
    if (text[0] === "-" && text.includes("s")) readsStdin = true;
    // An option name follows -o/-O, including after -c in a combined option.
    if (/[oO]$/.test(text) && args[at + 1]) at++;
  }
  if (wantsCode) return { code: args.slice(at, at + 1), targets };
  if (!readsStdin && args[at]?.text !== "-" && args[at]) targets.push(args[at]);
  return { targets };
}

const NODE = /^(?:node(?:js)?|bun|tsx|ts-node)$/;
const PYTHON = /^(?:python(?:[23](?:\.\d+)?)?|py)$/;
const AWK = /^(?:awk|gawk|mawk)$/;

/** Find file operands supplied to an interpreter, stopping before script arguments. */
export function interpreterOptions(name, args) {
  const targets = [];
  let testMode = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const { text } = arg;
    if (text === "--") {
      if (AWK.test(name)) return { targets, opaque: !targets.length };
      return { targets: [...targets, ...args.slice(i + 1, testMode ? undefined : i + 2)] };
    }
    if (text === "-") return { targets, opaque: true };
    if (!text.startsWith("-")) {
      // Awk takes an inline program unless -f already supplied its program.
      if (AWK.test(name)) return { targets, opaque: !targets.length };
      if (name === "deno" && /^(?:run|serve|test|bench)$/.test(text) && i === 0) {
        testMode = text === "test" || text === "bench";
        continue;
      }
      if (name === "deno" && i === 0) return { targets, opaque: true };
      return { targets: [...targets, ...args.slice(i, testMode ? undefined : i + 1)] };
    }
    if (NODE.test(name) && text === "--test") { testMode = true; continue; }
    const file = (NODE.test(name) && /^(?:-r|--require|--import)(?==|$)/.exec(text)) ||
      ((AWK.test(name) || name === "php") && /^(?:-f|--file(?==|$))/.exec(text));
    if (file) {
      const value = text.slice(file[0].length).replace(/^=/, "");
      const target = value ? { ...arg, text: value } : args[++i];
      if (!target) return { targets, opaque: true };
      targets.push(target);
      if (name === "php") return { targets };
      continue;
    }
    if (inlineInterpreterOption(name, text)) return { targets, opaque: true };
    if ((PYTHON.test(name) && /^-[WX]$/.test(text)) || (AWK.test(name) && /^-[vF]$/.test(text))) { i++; continue; }
    if (NODE.test(name) && /^(?:--(?:check|(?:no|trace)-warnings|enable-source-maps)|-c)$/.test(text)) continue;
    if ((PYTHON.test(name) && /^-[BEIOPqRsSuvx]+$/.test(text)) ||
        ((name === "perl" || name === "ruby") && /^-[wWT]+$/.test(text))) continue;
    // An unknown option may take the next word as its value. It cannot prove a script path.
    return { targets, opaque: true };
  }
  return { targets, opaque: !targets.length };
}

function inlineInterpreterOption(name, text) {
  if (NODE.test(name)) return /^(?:-[ep]|--(?:eval|print)(?==|$))/.test(text);
  if (PYTHON.test(name)) return /^-[cm]/.test(text);
  if (name === "php") return /^-r/.test(text);
  return /^(?:-[eE]|--eval(?==|$))/.test(text);
}
