#!/usr/bin/env node
// PreToolUse hook for Claude Code and Codex (#1796). It blocks a tool call that reads a .env file or a known token file,
// or that creates or changes a file under .github/workflows/. The call is data: nothing in it runs. Exit 2 blocks.
// Only what the call names is checked, so a kit script that tests whether .env exists, in its own code, runs as before.
// A shell command is split on ; && || | & and newlines. A segment that names a .env or token file passes only when it
// can't print the contents: test, [, ls, stat, rm, touch, chmod, find (no -exec), git check-ignore or ls-files, or cp
// with the file last. A segment that names .github/workflows passes only when it reads (cat, grep, git diff, ...) and
// writes no file.
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// A .env or .dev.vars name in command text: after a start, a space, a quote, `=`, `:`, `<`, `>`, `(`, `/` or `,`.
const ENV_IN_TEXT = /(?:^|[\s"'`=:<>(/,])(\.env(?:rc)?(?:\.[\w*?-]+)*|\.dev\.vars(?:\.[\w*?-]+)*)(?=$|[\s"'`;|&)<>/*?[\]])/g;
const ENV_NAME = /^(?:\.env(?:rc)?(?:\..+)?|\.dev\.vars(?:\..+)?)$/i;
// The template every app commits: it holds names, never values.
const EXAMPLE = /\.example$/i;
// Credential and token stores, after a home folder is written as `~/`. A process's environment is one too.
const TOKEN = new RegExp([
  String.raw`~/\.ssh/(?!known_hosts(?![\w.-])|config(?![\w.-])|[\w.-]*\.pub(?![\w.-]))`,
  String.raw`~/(?:\.aws/credentials|\.config/gh/hosts\.yml|\.config/gcloud/|\.docker/config\.json|\.kube/config)`,
  String.raw`~/(?:\.codex/auth\.json|\.claude/\.credentials\.json|\.npmrc|[._]netrc|\.pypirc|\.git-credentials|\.config/git/credentials)`,
  String.raw`~/(?:\.config/|Library/Preferences/)?\.wrangler/config/|~/\.gnupg/|~/\.azure/`,
  String.raw`/proc/(?:self|\d+)/environ`,
].join("|"));
const WORKFLOW_IN_TEXT = /(?:^|[\s"'`=:<>(/])\.github\/workflows(?=$|[\s"'`;|&)<>/*])/i;
const WORKFLOW_PATH = /(?:^|\/)\.github\/workflows(?:\/|$)/i;
const SEGMENT = /\r?\n|&&|\|\||[;|&]/;
const SHELLS = /^(?:sh|bash|zsh|dash)$/;
const LEADING = new Set(["(", "{", "!", "then", "do", "else", "time", "command"]);
const NAMES_ONLY = new Set(["test", "[", "[[", "ls", "stat", "rm", "touch", "chmod", "find"]);
const READS = new Set(["cat", "ls", "head", "tail", "less", "more", "grep", "egrep", "rg", "wc", "stat", "test", "[", "[[", "diff", "file", "find"]);
const GIT_NAMES_ONLY = new Set(["check-ignore", "ls-files"]);
const GIT_READS = new Set(["log", "diff", "show", "status", "ls-files", "blame", "check-ignore", "grep"]);
const FIND_ACTS = /(?:^|\s)-(?:exec|execdir|ok|okdir|delete|fprint\w*|fls)(?=\s|$)/;
// A substitution or input redirect can hand the file's contents to any program.
const FEEDS = /\$\(|`|<|>\(/;
// Output to a file. Output to /dev/null and a copy of one stream onto another write nothing.
const WRITES_FILE = (text) => />/.test(text.replace(/\d*>>?\s*\/dev\/null|\d*>&\d/g, ""));
const FILE_TOOLS = { read: ["Read", "Grep"], write: ["Edit", "MultiEdit", "Write", "NotebookEdit"] };
const PATCH_PATHS = /^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm;

const SECRET_WHY = "Agents never open .env files or token files (AGENTS.md rule 9): refer to a value by its name. To check that a file exists, use `test -f <file>`. Searching code for the text .env? Escape the dot: '\\.env'.";
const WORKFLOW_WHY = "Agents never create or change a GitHub Actions workflow (AGENTS.md, \"No GitHub Actions\"): checks run from the session. A workflow change is the person's.";

/** `text` with the home folder, as a path or as $HOME, written as `~/`. */
function tilde(text, home) {
  let out = text.replace(/\\/g, "/").replace(/"?\$\{?HOME\}?"?\//g, "~/");
  const root = home.replace(/\\/g, "/").replace(/\/$/, "");
  if (root && root !== "/") out = out.split(`${root}/`).join("~/");
  return out;
}

/** The program a shell segment runs, its git subcommand, and its words. */
function program(segment) {
  const words = segment.trim().split(/\s+/).map((w) => w.replace(/^["']|["']$/g, ""));
  while (words.length && (LEADING.has(words[0]) || /^[A-Za-z_]\w*=/.test(words[0]))) words.shift();
  const name = basename(words[0] ?? "");
  let sub = "";
  if (name === "git") {
    for (let i = 1; i < words.length; i++) {
      if (/^-[Cc]$/.test(words[i])) i++;
      else if (!words[i].startsWith("-")) { sub = words[i]; break; }
    }
  }
  return { name, sub, words };
}

/** True when a segment that names a secret file can't print it. */
function namesOnly(segment, mentions) {
  if (FEEDS.test(segment)) return false;
  const { name, sub, words } = program(segment);
  if (name === "find") return !FIND_ACTS.test(segment);
  if (NAMES_ONLY.has(name)) return true;
  if (name === "git") return GIT_NAMES_ONLY.has(sub);
  // cp reads its sources: the secret file may only be where it writes.
  return name === "cp" && mentions.every((m) => words.at(-1).endsWith(m)) && !words.slice(1, -1).some((w) => mentions.some((m) => w.endsWith(m)));
}

/** True when a segment that names .github/workflows only reads. */
function readsOnly(segment) {
  if (WRITES_FILE(segment)) return false;
  const { name, sub } = program(segment);
  if (name === "find") return !FIND_ACTS.test(segment);
  if (name === "git") return GIT_READS.has(sub);
  return READS.has(name);
}

/** The .env and token files `text` names, as they're written. */
function secretMentions(text, home) {
  const names = [...text.matchAll(ENV_IN_TEXT)].map((m) => m[1]).filter((name) => !EXAMPLE.test(name));
  const token = TOKEN.exec(tilde(text, home));
  return token ? [...names, token[0]] : names;
}

/** Why a shell command is blocked, or null. */
function commandVerdict(command, home) {
  for (const segment of command.split(SEGMENT)) {
    const secrets = secretMentions(segment, home);
    if (secrets.length && !namesOnly(segment, secrets)) return `blocked secret-read: the command names ${secrets[0]}. ${SECRET_WHY}`;
    if (WORKFLOW_IN_TEXT.test(segment) && !readsOnly(segment)) return `blocked workflow-write: the command may change .github/workflows/. ${WORKFLOW_WHY}`;
  }
  return null;
}

/** Why a file tool's path is blocked, or null. */
function pathVerdict(path, { home, cwd, writes }) {
  const full = tilde(resolve(cwd, path), home);
  if ((ENV_NAME.test(basename(full)) && !EXAMPLE.test(full)) || TOKEN.test(full)) return `blocked secret-read: ${path} is a .env or token file. ${SECRET_WHY}`;
  if (writes && WORKFLOW_PATH.test(full)) return `blocked workflow-write: ${path} is under .github/workflows/. ${WORKFLOW_WHY}`;
  return null;
}

/** A command given as a list (Codex): the script of `bash -lc <script>`, else the words joined. */
function script(list) {
  const [shell, flag] = list.map(String);
  return SHELLS.test(basename(shell)) && /^-\w*c$/.test(flag) && list.length === 3 ? String(list[2]) : list.join(" ");
}

/** Why the tool call is blocked, or null when it may run. `call` is the hook's JSON input. */
export function verdict(call, { home = homedir(), cwd = process.cwd() } = {}) {
  const tool = String(call?.tool_name ?? "");
  const input = call?.tool_input ?? {};
  const at = typeof call?.cwd === "string" && call.cwd ? call.cwd : cwd;
  const command = Array.isArray(input.command) ? script(input.command) : input.command;
  if (typeof command === "string" && /^\s*\*\*\* Begin Patch/.test(command)) {
    // Codex's apply_patch: each file it adds, changes, deletes or moves to.
    for (const m of command.matchAll(PATCH_PATHS)) {
      const why = pathVerdict((m[1] ?? m[2]).trim(), { home, cwd: at, writes: true });
      if (why) return why;
    }
    return null;
  }
  if (typeof command === "string") return commandVerdict(command, home);
  const writes = FILE_TOOLS.write.includes(tool);
  if (!writes && !FILE_TOOLS.read.includes(tool)) return null;
  const path = input.file_path ?? input.notebook_path ?? input.path;
  const why = typeof path === "string" && path ? pathVerdict(path, { home, cwd: at, writes }) : null;
  if (why || tool !== "Grep" || typeof input.glob !== "string") return why;
  return secretMentions(` ${input.glob}`, home).length ? `blocked secret-read: the search reads ${input.glob}. ${SECRET_WHY}` : null;
}

function main() {
  let call;
  try {
    call = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("blocked file-guard: the tool call couldn't be read, so it can't be checked.\n");
    return 2;
  }
  const why = verdict(call);
  if (why) process.stderr.write(`${why}\n`);
  return why ? 2 : 0;
}

/** True when node started this file, also through a symlink. */
function isMainModule() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main();
