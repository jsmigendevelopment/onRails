// The readers behind retro-gather.mjs (#830). Each one reads one source and makes no network call: git, the saved
// output of `gh ... --json`, the insights records, the earlier retros and a session transcript. Plain Node 22.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { validate } from "./insights-record.mjs";

/** True when the ISO time `iso` falls in the window { from, to } (milliseconds; `to` is not included). */
export const inWindow = (iso, w) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t >= w.from && t < w.to;
};

/** A JSON list saved from `gh pr list --json ...` or `gh issue list --json ...`. Throws a plain message. */
export function readList(file) {
  if (!existsSync(file)) throw new Error(`No file at ${file}`);
  let list;
  try { list = JSON.parse(readFileSync(file, "utf8")); } catch (err) { throw new Error(`${file} is not valid JSON (${err.message})`); }
  if (!Array.isArray(list)) throw new Error(`${file} must hold a JSON list, as gh ... --json prints`);
  return list;
}

/** The commits on HEAD in the window, as { sha, at, subject }. Null when `dir` is not a git repo. */
export function gitCommits(dir, w) {
  let out;
  try {
    out = execFileSync("git", ["log", `--since=${new Date(w.from).toISOString()}`, `--until=${new Date(w.to).toISOString()}`, "--format=%H%x09%cI%x09%s"],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null; // Not a git repo, or no commits yet.
  }
  return out.split("\n").filter(Boolean).map((line) => {
    const [sha, at, ...subject] = line.split("\t");
    return { sha, at, subject: subject.join("\t") };
  }).filter((c) => inWindow(c.at, w));
}

/** Every valid insights record in the window, oldest first, each with the `file` it came from. `skipped` counts the files that were not records. */
export function readInsights(dir, w) {
  const base = join(dir, "docs", "insights");
  if (!existsSync(base)) return { records: [], skipped: 0 };
  const records = [];
  let skipped = 0;
  for (const day of readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name))) {
    for (const name of readdirSync(join(base, day.name)).filter((n) => n.endsWith(".json"))) {
      let record;
      try { record = JSON.parse(readFileSync(join(base, day.name, name), "utf8")); } catch { record = null; } // not JSON: skipped
      if (!record || validate(record).length) skipped += 1;
      else if (inWindow(record.at, w)) records.push({ ...record, file: `docs/insights/${day.name}/${name}` });
    }
  }
  return { records: records.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), skipped };
}

/** The rows of the "## Actions" table of a retro, as { finding, action, owner, check, refs }. refs are the issue numbers the row names. */
export function parseActions(text) {
  const part = text.split(/^## Actions\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  return part.split("\n").filter((l) => l.startsWith("|") && !/^\|[\s:|-]+\|$/.test(l))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()))
    .filter((cells) => cells.length >= 4 && cells[0].toLowerCase() !== "finding")
    .map(([finding, action, owner, check, link = ""]) => ({ finding, action, owner, check, refs: [...`${action} ${link}`.matchAll(/#(\d+)/g)].map((m) => Number(m[1])) }));
}

/** The newest retro file before today's, as { file, actions }, or null. `skip` is the file this run will write. */
export function previousRetro(dir, today, skip) {
  const base = join(dir, "docs", "retros");
  if (!existsSync(base)) return null;
  const files = readdirSync(base).filter((n) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(n) && n !== skip && n.slice(0, 10) <= today).sort();
  const name = files.at(-1);
  return name ? { file: `docs/retros/${name}`, actions: parseActions(readFileSync(join(base, name), "utf8")) } : null;
}

/** The text of a message's content: a string, or the text blocks of a list. Tool results are not text. */
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((b) => b && typeof b.text === "string" && b.type !== "tool_result").map((b) => b.text).join("\n"));

/** A session log (JSONL, Claude Code or Codex): the owner's messages, how many turns and tool calls, and its first and last time. */
export function readTranscript(file) {
  if (!existsSync(file)) throw new Error(`No file at ${file}`);
  const out = { owner: [], turns: 0, toolCalls: 0, first: null, last: null };
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    let row;
    try { row = JSON.parse(line); } catch { continue; } // A torn line at the end of a live log.
    if (typeof row.timestamp === "string" && Number.isFinite(Date.parse(row.timestamp))) {
      out.first ??= row.timestamp;
      out.last = row.timestamp;
    }
    const msg = row.message ?? row.payload ?? row;
    const role = msg.role ?? (row.type === "user" || row.type === "assistant" ? row.type : undefined);
    const said = role === "user" ? textOf(msg.content).trim() : "";
    if (said) out.owner.push(said);
    if (said || role === "assistant") out.turns += 1;
    if (Array.isArray(msg.content)) out.toolCalls += msg.content.filter((b) => b && b.type === "tool_use").length;
    if (msg.type === "function_call" || msg.type === "local_shell_call") out.toolCalls += 1;
  }
  return out;
}
