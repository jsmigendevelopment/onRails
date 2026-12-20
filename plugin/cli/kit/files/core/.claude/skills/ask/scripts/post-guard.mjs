// PreToolUse for Bash (#3254): refuses a public GitHub post that holds a private name (private-names.mjs). It reads a
// command as data and never runs it. A post is a `gh` write (api with a body or a method other than GET, or pr, issue,
// release, gist and repo commands that create, edit, comment or review), a `curl` write to GitHub's API, or a `git push`.
// It scans the command's own words, its heredocs, and the files it posts (`-F body=@x`, `--body-file x`, `--input x`,
// `$(cat x)`, `cat x | …`), with base64 decoded; for a push, the added lines, file names and messages of the commits the
// remote doesn't have. A post to a repo on the private list's `repos` is allowed. A refusal names kinds, fields and entry
// numbers, never a name. Dependency-free, Node 22+.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, load, scan } from "./private-names.mjs";

const MAX_FILE = 1024 * 1024;
const GH_WRITES = {
  pr: /^(?:create|comment|edit|review|merge|close|reopen)$/,
  issue: /^(?:create|comment|edit|close|reopen|transfer)$/,
  release: /^(?:create|edit|upload)$/,
  gist: /^(?:create|edit)$/,
  repo: /^(?:create|edit|fork)$/,
  label: /^(?:create|edit)$/,
};
const BASE64 = /[A-Za-z0-9+/]{24,}={0,2}/g;

/** Splits a command into segments of words, and collects heredoc bodies. null when quotes don't close. */
export function tokenize(text) {
  const segments = [], heredocs = [], pending = [];
  let words = [], word = "", inWord = false, quote = null, i = 0, pipedFrom = null;
  const endWord = () => { if (inWord) words.push(word); word = ""; inWord = false; };
  const endSegment = (op) => {
    endWord();
    if (words.length) segments.push({ words, pipedFrom });
    pipedFrom = op === "|" && words.length ? segments.length - 1 : null;
    words = [];
  };
  while (i < text.length) {
    const c = text[i];
    if (quote === "'") { if (c === "'") quote = null; else word += c; i++; continue; }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && i + 1 < text.length && '"\\$`\n'.includes(text[i + 1])) { word += text[i + 1]; i++; }
      else word += c;
      i++; continue;
    }
    if (c === "'" || c === '"') { quote = c; inWord = true; i++; continue; }
    if (c === "\\" && i + 1 < text.length) { if (text[i + 1] !== "\n") word += text[i + 1]; inWord = true; i += 2; continue; }
    if (c === "<" && text[i + 1] === "<" && text[i + 2] !== "<") {
      endWord();
      const m = /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(text.slice(i));
      if (m) { pending.push(m[2]); i += m[0].length; continue; }
    }
    if (c === "\n") {
      endSegment("\n");
      i++;
      // Each pending heredoc body follows this newline, up to its delimiter line.
      for (const delim of pending.splice(0)) {
        const lines = [];
        while (i < text.length) {
          const end = text.indexOf("\n", i) === -1 ? text.length : text.indexOf("\n", i);
          const line = text.slice(i, end);
          i = end + 1;
          if (line.trim() === delim) break;
          lines.push(line);
        }
        heredocs.push(lines.join("\n"));
      }
      continue;
    }
    if (c === "$" && text[i + 1] === "(") {
      // A command substitution stays one word, so `$(cat body.md)` can be read as the file it names.
      let depth = 0, j = i + 1;
      for (; j < text.length; j++) { if (text[j] === "(") depth++; else if (text[j] === ")" && --depth === 0) break; }
      word += text.slice(i, j + 1); inWord = true; i = j + 1; continue;
    }
    if (";&|()".includes(c)) {
      const op = c === "|" && text[i + 1] === "|" ? "||" : c;
      endSegment(op);
      i += text[i + 1] === c ? 2 : 1;
      continue;
    }
    if (/\s/.test(c)) { endWord(); i++; continue; }
    word += c; inWord = true; i++;
  }
  if (quote) return null;
  endSegment("");
  return { segments, heredocs };
}

function program(words) {
  let at = 0;
  while (at < words.length && (/^[A-Za-z_]\w*=/.test(words[at]) || ["command", "env", "exec", "nice", "timeout"].includes(words[at]))) {
    at += words[at] === "timeout" && /^\d/.test(words[at + 1] ?? "") ? 2 : 1;
  }
  return { name: basename(words[at] ?? ""), args: words.slice(at + 1) };
}

function readText(path, cwd) {
  try {
    const full = resolve(cwd, path);
    if (statSync(full).size > MAX_FILE) return "";
    return readFileSync(full, "utf8");
  } catch {
    return ""; // A file that isn't there yet holds nothing to post; the heredoc that writes it is scanned instead.
  }
}

// The argument values that name a file to post, by program; the value is read and its path left out of the scan.
function fileRefs(name, args) {
  const refs = [], rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i], next = args[i + 1];
    const takesFile = name === "gh" ? /^(?:--input|--body-file|-F)$/.test(a) && !/=/.test(next ?? "=")
      : /^(?:-T|--upload-file)$/.test(a);
    const field = /^(?:-F|--field|-d|--data(?:-binary|-raw|-urlencode)?|--form)$/.test(a) && /^(?:[^=]*=)?@/.test(next ?? "");
    if (takesFile) { refs.push(next); i++; continue; }
    if (field) { rest.push(a, next.replace(/@.*$/, "")); refs.push(next.replace(/^[^@]*@/, "")); i++; continue; }
    const attached = /^(?:--input|--body-file)=(.+)$/.exec(a);
    if (attached) { refs.push(attached[1]); continue; }
    rest.push(a);
  }
  return { refs, rest };
}

function isGhWrite(args) {
  const [sub, verb] = args;
  if (sub === "api") {
    return args.some((a, i) => /^(?:-[fF]|--field|--raw-field|--input)$/.test(a) ||
      (/^(?:-X|--method)$/.test(a) && !/^get$/i.test(args[i + 1] ?? "")) || /^(?:-X|--method=)(?!get$)\w+$/i.test(a));
  }
  return Boolean(GH_WRITES[sub]?.test(verb ?? ""));
}

const isCurlWrite = (args) => args.some((a) => /(?:^|\/\/)(?:api|uploads)\.github\.com\b/.test(a)) &&
  args.some((a, i) => /^(?:-d|--data.*|-F|--form|-T|--upload-file|--json)$/.test(a) || (/^(?:-X|--request)$/.test(a) && !/^get$/i.test(args[i + 1] ?? "")));

function targetRepo(name, args) {
  for (let i = 0; i < args.length; i++) {
    if (name === "gh" && /^(?:-R|--repo)$/.test(args[i])) return args[i + 1]?.replace(/^.*github\.com\//, "") ?? null;
    const m = /(?:^|\/)repos\/([\w.-]+\/[\w.-]+)/.exec(args[i]);
    if (m) return m[1];
  }
  return null;
}

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 3000, maxBuffer: 16 * MAX_FILE, stdio: ["ignore", "pipe", "ignore"] });
}

const originRepo = (cwd, remote = "origin") => {
  try {
    return /github\.com[:/]+([^/]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(git(cwd, "remote", "get-url", remote).trim())?.[1] ?? null;
  } catch {
    return null;
  }
};

// The commits a push sends that no remote branch has: their messages, file names and added lines.
function pushFields(args, cwd) {
  const plain = args.filter((a) => !a.startsWith("-"));
  const remote = plain[0] ?? "origin";
  const sources = plain.slice(1).map((r) => r.replace(/^\+/, "").split(":")[0]).filter(Boolean);
  const repo = /github\.com/.test(remote) ? /github\.com[:/]+([^/]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(remote)?.[1] : originRepo(cwd, remote);
  let log;
  try {
    log = git(cwd, "log", "--no-color", "--no-ext-diff", "-p", "--format=%x00%h%n%B", ...(sources.length ? sources : ["HEAD"]), "--not", "--remotes");
  } catch {
    return { repo, fields: [] };
  }
  const fields = log.split("\0").filter(Boolean).map((commit) => {
    const [sha, ...lines] = commit.split("\n");
    const diffAt = lines.findIndex((l) => l.startsWith("diff --git "));
    const message = diffAt === -1 ? lines : lines.slice(0, diffAt);
    // Removed and context lines are already public or going away; file names are in the diff and +++ lines.
    const added = diffAt === -1 ? [] : lines.slice(diffAt).filter((l) => /^(?:diff --git |rename (?:from|to) |\+)/.test(l) && l !== "+++ /dev/null");
    return [[...message, ...added].join("\n"), `commit ${sha}`];
  });
  return { repo, fields };
}

// `git push`, after git's own options (-C <dir>, -c <key=value>, --no-pager …): the push's arguments and the folder
// it runs in, or null.
function pushArgs(args, cwd) {
  let dir = cwd;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "push") return { push: args.slice(i + 1), dir };
    if (args[i] === "-C") dir = resolve(dir, args[++i] ?? ".");
    else if (args[i] === "-c") i++;
    else if (!args[i].startsWith("-")) return null;
  }
  return null;
}

const isPrivate = (repo, list) => Boolean(repo) && list.some((r) => r === repo.toLowerCase() || (!r.includes("/") && r === repo.toLowerCase().split("/").pop()));

function withBase64(text) {
  const extra = [];
  for (const m of text.matchAll(BASE64)) {
    const decoded = Buffer.from(m[0], "base64").toString("utf8");
    if (!decoded.includes("\ufffd")) extra.push(decoded);
  }
  return extra.length ? `${text}\n${extra.join("\n")}` : text;
}

function catFiles(text, cwd) {
  return text.replace(/\$\(\s*(?:cat\s+|<\s*)([^\s()]+)\s*\)/g, (_, path) => readText(path, cwd));
}

/** The fields a command would post publicly, as [text, field] pairs, or null when it posts nothing public. */
export function postedFields(command, { cwd = process.cwd(), privateRepos = [] } = {}) {
  if (!/\b(?:gh|curl|git)\b/.test(command)) return null;
  const parsed = tokenize(command);
  if (!parsed) return [[command, "command"]];
  const fields = [];
  let posts = false;
  for (const { words, pipedFrom } of parsed.segments) {
    const { name, args } = program(words);
    // A `cd` earlier in the line moves where later files are read and pushes are counted.
    if (name === "cd") { cwd = resolve(cwd, args[0] ?? homedir()); continue; }
    if (name === "git") {
      const found = pushArgs(args, cwd);
      if (!found) continue;
      const { repo, fields: pushed } = pushFields(found.push, found.dir);
      if (!isPrivate(repo, privateRepos)) fields.push(...pushed);
      continue;
    }
    if (!((name === "gh" && isGhWrite(args)) || (name === "curl" && isCurlWrite(args)))) continue;
    const repo = targetRepo(name, args) ?? (name === "gh" ? originRepo(cwd) : null);
    if (isPrivate(repo, privateRepos)) continue;
    const { refs, rest } = fileRefs(name, args);
    posts = true;
    fields.push([withBase64(catFiles(rest.join(" "), cwd)), "command"]);
    for (const ref of refs) {
      if (ref !== "-") fields.push([withBase64(readText(ref, cwd)), `file ${basename(ref)}`]);
      else if (pipedFrom !== null) {
        const from = program(parsed.segments[pipedFrom].words);
        if (from.name === "cat") for (const f of from.args) fields.push([withBase64(readText(f, cwd)), `file ${basename(f)}`]);
      }
    }
  }
  // A heredoc can feed the post (`--input -`) or write the file it posts, so every one counts once a post is found.
  if (posts) for (const body of parsed.heredocs) fields.push([withBase64(body), "heredoc"]);
  return fields.length ? fields : null;
}

/** The refusal line for a Bash call, or null to let it run. */
export function verdict(call, { env = process.env, home = homedir(), cwd = process.cwd() } = {}) {
  const input = call?.tool_input ?? {};
  const command = Array.isArray(input.command) ? input.command.join(" ") : input.command;
  if (typeof command !== "string" || !/\b(?:gh|curl|git)\b/.test(command)) return null;
  const at = [input.workdir, call?.cwd].find((v) => typeof v === "string" && v) ?? cwd;
  let matcher;
  try {
    matcher = load({ env, home });
  } catch (error) {
    return `blocked private-name: ${error.message}. Fix the list before posting.`;
  }
  if (!matcher.terms.length) return null;
  const fields = postedFields(command, { cwd: at, privateRepos: matcher.repos });
  if (!fields) return null;
  const hits = fields.flatMap(([text, field]) => scan(matcher, text, field));
  return hits.length
    ? `blocked private-name: this public post has ${describe(hits)}. Take them out (a commit: rewrite it), or post to a private repo.`
    : null;
}

// Run directly (Codex on Windows): the call on stdin, exit 2 with the reason on a refusal.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  let why;
  try {
    why = verdict(JSON.parse(readFileSync(0, "utf8")));
  } catch {
    why = "blocked private-name: the post guard could not read the call.";
  }
  if (why) {
    process.stderr.write(`${why}\n`);
    process.exitCode = 2;
  }
}
