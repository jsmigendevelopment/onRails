// Options that select a command from a string (for example env -S) are intentionally
// absent. The guard cannot identify the command or its arguments in those forms.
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
