#!/usr/bin/env node
// PreToolUse hook for Claude Code and Codex (#1796). It blocks a tool call that reads a .env file or a known token file,
// and no call may write a file under .github/workflows/, new or changed. The call is data: nothing in it runs. Exit 2
// blocks.
// Only what the call names is checked, so a kit script that tests whether .env exists, in its own code, runs as before.
// A shell command is split on ; && || | & and newlines. A segment that names a .env or token file passes only when it
// can't print the contents: test, [, ls, stat, rm, touch, chmod, find (no -exec), git check-ignore or ls-files, cp
// with the file last (no -t), or the kit's documented `clerk env pull --file .env...` step, which writes and prints
// nothing. A segment that names .github/workflows is not blocked when it only reads (cat, grep, git diff, ...) and
// writes no file. Once a segment names either, a later xargs or parallel must run such a command too, and a later
// shell is refused: a pipe hands the names on. A token folder (~/.ssh, ~/.aws, ...) named whole or with a glob is a
// read of every file in it, and so is a Grep tool search of a folder that holds one (the home folder included).
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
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
// Whole credential stores in the home folder: a read of the folder, or of a glob in it, reads every key inside.
const STORE_DIRS = [".ssh", ".aws", ".config/gh", ".config/gcloud", ".gnupg", ".kube", ".azure", ".docker", ".wrangler",
  ".config/.wrangler", "Library/Preferences/.wrangler"];
const STORE_IN_TEXT = new RegExp(String.raw`~/(?:${STORE_DIRS.map((d) => d.replace(/\./g, "\\.")).join("|")})/?`
  + String.raw`(?:[^\s"'${"`"};|&()<>/]*[*?[][^\s"'${"`"};|&()<>]*)?(?=$|[\s"'${"`"};|&()<>])`);
// The kit's own Clerk step (secrets/providers/clerk.md): it writes the keys to the named file and prints no value.
const CLERK_PULL = /^pnpm dlx clerk(?:@latest)? env pull(?: --instance [\w-]+)? --file \.env[\w.-]*$/;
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
// cp into a target folder: the files after -t are all sources. git's --output writes a file, and git grep -O runs one.
const CP_TARGET = /^(?:-[a-zA-Z]*t|--target-directory)/;
const GIT_OUTPUT = /^--output(?:=|$)/;
const GIT_PAGER = /^(?:-O|--open-files-in-pager)/;
// Programs that act on the names a pipe hands them, and an xargs option that takes the next word as its value.
const HANDS_ON = new Set(["xargs", "parallel"]);
const RUNS_INPUT = new Set(["sh", "bash", "zsh", "dash", "source", ".", "eval", "while"]);
const XARGS_VALUE = /^(?:-[IdnPLsaE]|--(?:replace|delimiter|max-args|max-procs|max-lines|max-chars|arg-file|eof))$/;
// A substitution or input redirect can hand the file's contents to any program.
const FEEDS = /\$\(|`|<|>\(/;
// Output to a file. Output to /dev/null and a copy of one stream onto another write nothing.
const WRITES_FILE = (text) => />/.test(text.replace(/\d*>>?\s*\/dev\/null|\d*>&\d/g, ""));
const FILE_TOOLS = { read: ["Read", "Grep"], write: ["Edit", "MultiEdit", "Write", "NotebookEdit"] };
const PATCH_PATHS = /^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm;

const SECRET_WHY = "Agents never open .env files or token files (AGENTS.md rule 9): refer to a value by its name. To check that a file exists, use `test -f <file>`. Searching code for the text .env? Escape the dot: '\\.env'.";
const WORKFLOW_WHY = "Checks run from the session (AGENTS.md, \"No GitHub Actions\"), and no agent makes a workflow change: that is the person's call.";
// The block's kind, as the message's first word after "blocked". A name, so the no-Actions scan reads it as code (#387).
const WORKFLOW_KIND = "workflow-write";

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
  if (CLERK_PULL.test(segment.trim())) return true;
  if (FEEDS.test(segment)) return false;
  const { name, sub, words } = program(segment);
  if (name === "find") return !FIND_ACTS.test(segment);
  if (NAMES_ONLY.has(name)) return true;
  if (name === "git") return GIT_NAMES_ONLY.has(sub);
  // cp reads its sources: the secret file may only be where it writes, and with -t every file named is a source.
  if (name !== "cp" || words.some((w) => CP_TARGET.test(w))) return false;
  return mentions.every((m) => words.at(-1).endsWith(m)) && !words.slice(1, -1).some((w) => mentions.some((m) => w.endsWith(m)));
}

/** True when a command that xargs runs on piped names can't print a file: it only lists, tests or removes. */
function listsOnly(inner) {
  if (!inner) return true;
  if (FEEDS.test(inner)) return false;
  const { name } = program(inner);
  return name === "find" ? !FIND_ACTS.test(inner) : NAMES_ONLY.has(name);
}

/** True when a segment only reads, so it can't change .github/workflows. */
function readsOnly(segment) {
  if (WRITES_FILE(segment)) return false;
  const { name, sub, words } = program(segment);
  if (name === "find") return !FIND_ACTS.test(segment);
  if (name === "git") return GIT_READS.has(sub) && !words.some((w) => GIT_OUTPUT.test(w) || (sub === "grep" && GIT_PAGER.test(w)));
  return READS.has(name);
}

/** The command xargs or parallel runs on the names piped in ("" for echo), true for a shell that runs its input, else null. */
function handedOn(segment) {
  const { name, words } = program(segment);
  if (RUNS_INPUT.has(name)) return true;
  if (!HANDS_ON.has(name)) return null;
  let i = 1;
  while (words[i]?.startsWith("-")) i += XARGS_VALUE.test(words[i]) ? 2 : 1;
  return words.slice(i).join(" ");
}

/** The .env and token files `text` names, as they're written. */
function secretMentions(text, home) {
  const names = [...text.matchAll(ENV_IN_TEXT)].map((m) => m[1]).filter((name) => !EXAMPLE.test(name));
  const named = tilde(text, home);
  const token = TOKEN.exec(named) ?? STORE_IN_TEXT.exec(named);
  return token ? [...names, token[0]] : names;
}

const secretWhy = (name) => `blocked secret-read: the command names ${name}. ${SECRET_WHY}`;
const WORKFLOW_BLOCK = `blocked ${WORKFLOW_KIND}: agents never write under .github/workflows/, and this command may. ${WORKFLOW_WHY}`;

/** Why a shell command is blocked, or null. A name in one segment counts for every later one: a pipe hands it on. */
function commandVerdict(command, home) {
  let secret = null;
  let workflow = false;
  for (const segment of command.split(SEGMENT)) {
    const secrets = secretMentions(segment, home);
    if (secrets.length && !namesOnly(segment, secrets)) return secretWhy(secrets[0]);
    const named = WORKFLOW_IN_TEXT.test(segment);
    if (named && !readsOnly(segment)) return WORKFLOW_BLOCK;
    const handed = handedOn(segment);
    if (handed !== null && secret && (handed === true || !listsOnly(handed))) return secretWhy(secret);
    if (handed !== null && workflow && (handed === true || (handed && !readsOnly(handed)))) return WORKFLOW_BLOCK;
    secret ??= secrets[0] ?? null;
    workflow ||= named;
  }
  return null;
}

/** A path as the tool reads it: `~` is the home folder. */
const expand = (path, home) => (path === "~" ? home : path.startsWith("~/") ? join(home, path.slice(2)) : path);

/** True when a search of the folder `full` (absolute) reaches a credential store: the folder holds one. */
function holdsStore(full, home) {
  const dir = full.replace(/\\/g, "/").replace(/\/$/, "");
  const root = home.replace(/\\/g, "/").replace(/\/$/, "");
  return STORE_DIRS.some((store) => `${root}/${store}`.startsWith(`${dir}/`));
}

/** Why a file tool's path is blocked, or null. `searches` is a Grep, which reads every file under a folder. */
function pathVerdict(path, { home, cwd, writes, searches = false }) {
  const absolute = resolve(cwd, expand(path, home));
  const full = tilde(absolute, home);
  const secret = (ENV_NAME.test(basename(full)) && !EXAMPLE.test(full)) || TOKEN.test(full) || STORE_IN_TEXT.test(full);
  if (secret || (searches && holdsStore(absolute, home))) return `blocked secret-read: ${path} is or holds a .env or token file. ${SECRET_WHY}`;
  if (writes && WORKFLOW_PATH.test(full)) return `blocked ${WORKFLOW_KIND}: agents never write under .github/workflows/, and ${path} is there. ${WORKFLOW_WHY}`;
  return null;
}

/** A command given as a list (Codex): the script of `bash -lc <script>`, else the words joined. */
function script(list) {
  const [shell = "", flag = ""] = list.map(String);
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
  const searches = tool === "Grep";
  // A Grep with no path searches the folder the tool runs in.
  const path = input.file_path ?? input.notebook_path ?? input.path ?? (searches ? at : undefined);
  const why = typeof path === "string" && path ? pathVerdict(path, { home, cwd: at, writes, searches }) : null;
  if (why || !searches || typeof input.glob !== "string") return why;
  return secretMentions(` ${input.glob}`, home).length ? `blocked secret-read: the search reads ${input.glob}. ${SECRET_WHY}` : null;
}

function main() {
  let why;
  try {
    why = verdict(JSON.parse(readFileSync(0, "utf8")));
  } catch {
    // Unreadable input, or a shape the guard didn't expect: block, since the call can't be checked.
    process.stderr.write("blocked file-guard: the tool call couldn't be read, so it can't be checked.\n");
    return 2;
  }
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
