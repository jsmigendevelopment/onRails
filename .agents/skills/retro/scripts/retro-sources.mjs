// The readers behind retro-gather.mjs (#830): git, the saved
// output of `gh ... --json`, the insights records, the earlier retros and a session transcript. Plain Node 22.
// Inputs are untrusted (#856): a named pipe is never opened, a link that leaves the repo is never followed, a bad
// line is skipped, and no error echoes a file's content.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { checkoutTrust } from "../../ask/scripts/github-records.mjs";
import { validate } from "./insights-record.mjs";

const GIT_ROUTING = /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/i;

/** True when the ISO time `iso` falls in the window { from, to } (milliseconds; `to` is not included). */
export const inWindow = (iso, w) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t >= w.from && t < w.to;
};

/** Text with every line break (also vertical tab, form feed, U+0085, U+2028 and U+2029) turned into one space, so it fits a table row or a one-line fact. */
export const flat = (text) => String(text ?? "").replace(/\s*[\r\n\v\f\u0085\u2028\u2029]+\s*/g, " ").trim();

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** True when the first `end` characters of `text` hold a mistake that is not just a cut-off end. Once true it stays true for any longer start, so a search can use it. */
function brokenBy(text, end) {
  const part = text.slice(0, end);
  try {
    JSON.parse(part);
    return false; // Complete so far: a mistake, if any, is in the lines that follow.
  } catch (err) {
    const at = /at position (\d+)/.exec(err.message);
    return !(/end of JSON input/.test(err.message) || (at !== null && Number(at[1]) >= part.length));
  }
}

/** The line of the first mistake in `text` that is not just a cut-off end: a binary search over the lines, so a large file costs a few parses, not one per line. The engine's own message quotes the content, so it is not used. */
function badLine(text) {
  const ends = [];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) ends.push(i);
  ends.push(text.length);
  let [low, high] = [0, ends.length - 1]; // the answer is a line index in [low, high]; the last line is the fallback
  while (low < high) {
    const mid = (low + high) >> 1;
    if (brokenBy(text, ends[mid])) high = mid;
    else low = mid + 1;
  }
  return low + 1;
}

/** The text of a file given on the command line, only when it is a regular file, so a named pipe is never opened. Throws a plain message. */
function readPlain(file) {
  if (!existsSync(file)) throw new Error(`No file at ${file}`);
  if (!statSync(file).isFile()) throw new Error(`${file} is not a regular file (a named pipe or a folder is not read)`);
  return readFileSync(file, "utf8");
}

/** A JSON list saved from `gh pr list --json ...` or `gh issue list --json ...`. Items that are not objects (a null) are dropped. Throws a plain message. */
export function readList(file) {
  const text = readPlain(file);
  let list;
  try { list = JSON.parse(text); } catch { throw new Error(`${file} is not valid JSON (the first mistake is at line ${badLine(text)}; the content is not shown)`); }
  if (!Array.isArray(list)) throw new Error(`${file} must hold a JSON list, as gh ... --json prints`);
  return list.filter(isObject);
}

const inside = (root, path) => path === root || path.startsWith(root + sep);

/** The text of a file inside the repo `root` (its real path), or null. A named pipe, a device or a link that leaves the repo is never opened. */
export function readInside(root, file) {
  try {
    const real = lstatSync(file).isSymbolicLink() ? realpathSync(file) : file;
    if (!inside(root, real) || !statSync(real).isFile()) return null;
    return readFileSync(real, "utf8");
  } catch {
    return null;
  }
}

/** The real path of a folder when it is inside the repo, else null (missing, or a link that leads out). */
function folderIn(root, path) {
  try {
    const real = realpathSync(path);
    return inside(root, real) ? real : null;
  } catch {
    return null;
  }
}

/** Resolve snapshot trust in the same checkout as the history. */
export function snapshotTrust(dir) {
  if (dir === undefined) return checkoutTrust();
  // The shared trust helpers read process.env for their synchronous Git calls.
  const inherited = Object.entries(process.env).filter(([name]) => GIT_ROUTING.test(name));
  for (const [name] of inherited) delete process.env[name];
  try {
    return checkoutTrust(dir);
  } finally {
    for (const [name, value] of inherited) process.env[name] = value;
  }
}

function git(dir, args, remote = false) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" };
  if (dir !== undefined) {
    for (const name of Object.keys(env)) {
      if (GIT_ROUTING.test(name)) delete env[name];
    }
  }
  try {
    return execFileSync("git", args, {
      cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
      env,
      ...(remote ? { timeout: 10000 } : {}),
    });
  } catch {
    return null; // The caller can fall back without exposing git's remote URLs or errors.
  }
}

/** The commits on `ref` in the window, as { sha, at, subject }. Null when the ref cannot be read. */
export function gitCommits(dir, w, ref = "HEAD") {
  const out = git(dir, ["log", `--since=${new Date(w.from).toISOString()}`, `--until=${new Date(w.to).toISOString()}`, "--format=%H%x09%cI%x09%s", ref, "--"]);
  if (out === null) return null;
  return out.split("\n").filter(Boolean).map((line) => {
    const [sha, at, ...subject] = line.split("\t");
    return { sha, at, subject: flat(subject.join("\t")) };
  }).filter((c) => inWindow(c.at, w));
}

/** Fetch the current default branch and count the commits missing from the checkout. */
export function gitHistory(dir, w) {
  // Git also accepts a path named origin when the remote is missing.
  const advertised = git(dir, ["remote", "get-url", "origin"]) === null
    ? null : git(dir, ["ls-remote", "--symref", "origin", "HEAD"], true);
  const branch = /^ref: refs\/heads\/([^\s]+)\tHEAD$/m.exec(advertised ?? "")?.[1];
  if (branch) {
    const ref = `refs/remotes/origin/${branch}`;
    const fetched = git(dir, ["fetch", "--quiet", "--no-recurse-submodules", "--no-auto-maintenance", "--no-tags", "--no-prune", "--no-prune-tags",
      "--no-write-fetch-head", "--refmap=", "origin", `+refs/heads/${branch}:${ref}`], true);
    const tip = fetched === null ? null : git(dir, ["rev-parse", "--verify", ref])?.trim();
    if (tip) {
      const commits = gitCommits(dir, w, tip);
      if (commits !== null) {
        const behind = git(dir, ["rev-list", "--count", `HEAD..${tip}`, "--"]);
        return { commits, behind: behind === null ? null : Number(behind), fetchFailed: false };
      }
    }
  }
  return { commits: gitCommits(dir, w) ?? [], behind: null, fetchFailed: true };
}

/** Windowed insights records, oldest first, and PRs with a valid review at any time. `skipped` counts invalid records, `unsafe` the entries left unopened. */
export function readInsights(dir, w) {
  const out = { records: [], reviewedPrs: new Set(), skipped: 0, unsafe: 0 };
  if (!existsSync(join(dir, "docs", "insights"))) return out;
  const root = realpathSync(dir);
  const base = folderIn(root, join(dir, "docs", "insights"));
  if (!base) return { ...out, unsafe: 1 };
  for (const day of readdirSync(base, { withFileTypes: true }).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.name))) {
    if (!day.isDirectory()) { out.unsafe += 1; continue; } // A link or a pipe named like a day is not followed.
    for (const name of readdirSync(join(base, day.name)).filter((n) => n.endsWith(".json"))) {
      const text = readInside(root, join(base, day.name, name));
      if (text === null) { out.unsafe += 1; continue; }
      let record;
      try { record = JSON.parse(text); } catch { record = null; } // not JSON: skipped
      if (!record || validate(record).length) {
        out.skipped += 1;
        continue;
      }
      if (record.kind === "review" && record.pr != null) out.reviewedPrs.add(record.pr);
      if (inWindow(record.at, w)) out.records.push({ ...record, file: `docs/insights/${day.name}/${name}` });
    }
  }
  out.records.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return out;
}

/** The rows of the "## Actions" table of a retro, as { finding, action, owner, check, refs }. refs are the issue numbers the row names. */
export function parseActions(text) {
  const part = text.split(/^## Actions\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  return part.split("\n").filter((l) => l.startsWith("|") && !/^\|[\s:|-]+\|$/.test(l))
    .map((l) => l.split("|").slice(1, -1).map(flat))
    .filter((cells) => cells.length >= 4 && cells[0].toLowerCase() !== "finding")
    .map(([finding, action, owner, check, link = ""]) => ({ finding, action, owner, check, refs: [...`${action} ${link}`.matchAll(/#(\d+)/g)].map((m) => Number(m[1])) }));
}

/** The newest readable retro file before today's, as { retro: { file, actions } or null, unsafe }. `skip` is the file this run will write. */
export function previousRetro(dir, today, skip) {
  if (!existsSync(join(dir, "docs", "retros"))) return { retro: null, unsafe: 0 };
  const root = realpathSync(dir);
  const base = folderIn(root, join(dir, "docs", "retros"));
  if (!base) return { retro: null, unsafe: 1 };
  const names = readdirSync(base).filter((n) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(n) && n !== skip && n.slice(0, 10) <= today).sort().reverse();
  let unsafe = 0;
  for (const name of names) {
    const text = readInside(root, join(base, name));
    if (text !== null) return { retro: { file: `docs/retros/${name}`, actions: parseActions(text) }, unsafe };
    unsafe += 1; // Not opened: the next newest retro stands in.
  }
  return { retro: null, unsafe };
}

/** The text of a message's content: a string, or the text blocks of a list. Tool results are not text. */
const textOf = (content) => (typeof content === "string" ? content : (Array.isArray(content) ? content : []).filter((b) => b && typeof b.text === "string" && b.type !== "tool_result").map((b) => b.text).join("\n"));

/** A session log (JSONL, Claude Code or Codex): the owner's messages (one line each), how many turns and tool calls, and its first and last time. */
export function readTranscript(file) {
  const out = { owner: [], turns: 0, toolCalls: 0, first: null, last: null };
  for (const line of readPlain(file).split("\n").filter(Boolean)) {
    let row;
    try { row = JSON.parse(line); } catch { continue; } // A torn line at the end of a live log.
    if (!isObject(row)) continue; // A null or a bare value is no message.
    if (typeof row.timestamp === "string" && Number.isFinite(Date.parse(row.timestamp))) {
      out.first ??= row.timestamp;
      out.last = row.timestamp;
    }
    const msg = [row.message, row.payload].find(isObject) ?? row;
    const role = msg.role ?? (row.type === "user" || row.type === "assistant" ? row.type : undefined);
    const said = role === "user" ? flat(textOf(msg.content)) : "";
    if (said) out.owner.push(said);
    if (said || role === "assistant") out.turns += 1;
    if (Array.isArray(msg.content)) out.toolCalls += msg.content.filter((b) => b && b.type === "tool_use").length;
    if (msg.type === "function_call" || msg.type === "local_shell_call") out.toolCalls += 1;
  }
  return out;
}
