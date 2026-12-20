// The readers behind retro-gather.mjs (#830). Each one reads one source and makes no network call: git, the saved
// output of `gh ... --json`, the insights records, the earlier retros and a session transcript. Plain Node 22.
// Inputs are untrusted (#856): a named pipe is never opened, a link that leaves the repo is never followed, a bad
// line is skipped, and no error echoes a file's content.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { githubSlug } from "../../ask/scripts/trust-live.mjs";
import { validate } from "./insights-record.mjs";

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

function readGit(dir, args) {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** The first origin tracking ref that resolves to a commit. */
export function gitTrackingTip(dir) {
  for (const ref of ["HEAD", "main", "master"]) {
    const name = `refs/remotes/origin/${ref}`;
    // rev-parse can resolve a tag with the same name when the exact tracking ref is missing.
    if (readGit(dir, ["show-ref", "--verify", "--hash", name]) === null) continue;
    const tip = readGit(dir, ["rev-parse", "--verify", `${name}^{commit}`, "--"]);
    if (tip) return tip.trim();
  }
  return null;
}

export function gitBehind(dir, tip) {
  const count = readGit(dir, ["rev-list", "--count", `HEAD..${tip}`, "--"]);
  return count === null ? null : Number(count);
}

/** The commits in the window from HEAD or, with a tip, the tracking commits absent from HEAD. */
export function gitCommits(dir, w, tip) {
  // With an unborn HEAD, every commit on the tracking tip is absent locally.
  const revisions = tip ? ["--ignore-missing", tip, "^HEAD"] : [];
  const out = readGit(dir, ["log", `--since=${new Date(w.from).toISOString()}`, `--until=${new Date(w.to).toISOString()}`, "--format=%H%x09%cI%x09%s",
    ...revisions, "--"]);
  if (out === null) return null; // Not a git repo, or no commits yet.
  return out.split("\n").filter(Boolean).map((line) => {
    const [sha, at, ...subject] = line.split("\t");
    return { sha, at, subject: flat(subject.join("\t")) };
  }).filter((c) => inWindow(c.at, w));
}

/** Every valid insights record in the window, oldest first, each with the `file` it came from. `skipped` counts the files that were not records, `unsafe` the entries left unopened (a named pipe, or a link that leaves the repo). */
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

// The Actions table's columns by header word (#2416). A table with no ID column is the older five-column one.
const COLUMNS = { id: "id", finding: "finding", action: "action", owner: "owner", check: "check", due: "due", disposition: "disposition", link: "link", issue: "link", verified: "verified" };
const LEGACY = ["finding", "action", "owner", "check", "link"];
/** An action's stable ID: RA-<yyyymmdd of the retro that opened it>-<n>. */
export const ACTION_ID = /^RA-\d{8}-\d+$/;
export const DISPOSITIONS = ["act", "defer", "accept risk", "retire"];

const columnOf = (header) => COLUMNS[header.toLowerCase().split(/\s+/)[0]] ?? null;

// A GitHub issue or pull request URL, an owner/repo#n shorthand, and a Markdown link around either (#3513).
const ISSUE_URL = /https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)\/(?:issues|pull)\/(\d+)\b[^\s)|]*/gi;
const SHORTHAND = /(?<![\w/.-])([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)#(\d+)\b/g;
const MD_LINK = /\[([^\]]*)\]\(([^)\s]*)\)/g;

/** This checkout's GitHub owner/repo, lower case, from its origin remote; null without one. */
export function originSlug(dir) {
  return githubSlug(readGit(dir, ["remote", "get-url", "origin"])?.trim() ?? "")?.toLowerCase() ?? null;
}

/**
 * The issues a cell names, keyed by repository (#3513): a number for this repository (a bare #42, or a link to `self`, the
 * checkout's owner/repo), and "owner/repo#42" for any other, so another repository's #42 never takes the local #42's state.
 * Without `self`, every link counts as another repository's. A Markdown link's label is not read when its target names an issue.
 */
export function refsOf(text, self) {
  const refs = [];
  const key = (owner, repo, n) => {
    const slug = `${owner}/${repo}`.toLowerCase();
    refs.push(slug === self ? Number(n) : `${slug}#${Number(n)}`);
    return " ";
  };
  const urls = (s) => s.replace(ISSUE_URL, (_, owner, repo, n) => key(owner, repo, n));
  const rest = text
    .replace(MD_LINK, (whole, label, target) => (new RegExp(ISSUE_URL.source, "i").test(target) ? urls(target) : `${label} ${target}`))
    .replace(ISSUE_URL, (_, owner, repo, n) => key(owner, repo, n))
    .replace(SHORTHAND, (_, owner, repo, n) => key(owner, repo, n));
  for (const m of rest.matchAll(/#(\d+)/g)) refs.push(Number(m[1]));
  return refs;
}

/** How a ref reads in a report: #42 for this repository, owner/repo#42 for another. */
export const refLabel = (ref) => (typeof ref === "number" ? `#${ref}` : ref);

/** The state of the issue a ref names, from this repository's issue list; another repository's issue is always unknown. */
export const refState = (ref, states) => (typeof ref === "number" ? states.get(ref) ?? "unknown" : "unknown");

/** The rows of the "## Actions" table of a retro, as { id, finding, action, owner, check, due, disposition, verified, refs }. refs are the issues the row names (refsOf); `self` is the checkout's owner/repo. */
export function parseActions(text, self = null) {
  const part = text.split(/^## Actions\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  const rows = part.split("\n").filter((l) => l.startsWith("|") && !/^\|[\s:|-]+\|$/.test(l)).map((l) => l.split("|").slice(1, -1).map(flat));
  const header = rows.find((cells) => cells.some((c) => /^(finding|id)$/i.test(c)));
  const names = header ? header.map(columnOf) : LEGACY;
  return rows.filter((cells) => cells !== header && cells.length >= 4).map((cells) => {
    const row = Object.fromEntries(names.map((n, i) => [n, cells[i] ?? ""]).filter(([n]) => n));
    const { id = "", finding = "", action = "", owner = "", check = "", due = "", disposition = "", verified = "", link = "" } = row;
    return { id: ACTION_ID.test(id) ? id : "", finding, action, owner, check, due, disposition: disposition.toLowerCase().replace(/-/g, " "), verified: verified.toLowerCase(),
      refs: refsOf(`${action} ${link}`, self) };
  });
}

/** Every retro file in docs/retros, oldest first, as [name, text]. `skip` is the file this run will write. */
function datedRetros(dir, today, skip) {
  if (!existsSync(join(dir, "docs", "retros"))) return { files: [], unsafe: 0 };
  const root = realpathSync(dir);
  const base = folderIn(root, join(dir, "docs", "retros"));
  if (!base) return { files: [], unsafe: 1 };
  const names = readdirSync(base).filter((n) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(n) && n !== skip && n.slice(0, 10) <= today).sort();
  const files = names.map((n) => [n, readInside(root, join(base, n))]);
  return { files: files.filter(([, t]) => t !== null), unsafe: files.filter(([, t]) => t === null).length };
}

/**
 * Every action with an ID across every dated retro (#2416), once each. The first retro that names an ID sets its owner,
 * finding and action; a later one updates its due, disposition, verified and links. `open` is true while the action is
 * act or defer and not verified "yes". Rows with no ID (the older table) are not carried.
 */
export function retroActions(dir, today, skip) {
  const { files, unsafe } = datedRetros(dir, today, skip);
  const byId = new Map();
  const self = originSlug(dir);
  for (const [name, text] of files) {
    for (const a of parseActions(text, self).filter((x) => x.id)) {
      const seen = byId.get(a.id);
      if (!seen) { byId.set(a.id, { ...a, file: `docs/retros/${name}` }); continue; }
      for (const key of ["due", "disposition", "verified", "check"]) if (a[key]) seen[key] = a[key];
      seen.refs = [...new Set([...seen.refs, ...a.refs])];
      seen.last = `docs/retros/${name}`;
    }
  }
  const actions = [...byId.values()].map((a) => ({ ...a, open: ["act", "defer", ""].includes(a.disposition) && a.verified !== "yes" }));
  return { actions, unsafe };
}

/** True when an open action is due on `today`: a date on or before it, or a trigger (any other text), which is checked each run. */
export const isDue = (a, today) => a.open && (!/^\d{4}-\d{2}-\d{2}$/.test(a.due) || a.due <= today);

/** What a carried action's record shows (#2416): its issues' state and its check's result, kept apart. */
export function outcome(a, states) {
  const issues = a.refs.map((r) => refState(r, states));
  const issue = !issues.length ? "no issue" : issues.every((s) => s === "closed") ? "issue closed" : issues.includes("open") ? "issue open" : "issue state unknown";
  const check = a.verified === "no eligible case" ? "no eligible case" : a.verified === "no" ? "check failed" : "not verified";
  return `${issue}; ${check}`;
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
    if (text !== null) return { retro: { file: `docs/retros/${name}`, actions: parseActions(text, originSlug(dir)) }, unsafe };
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
