// The rules and decisions half of reload.mjs (#2415). Both are rendered from the files on disk now, never from a
// summary, so a superseded rule or a replaced decision can't come back. Local files and git only.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Each role's rule set: sections of the root AGENTS.md. Every role gets the shared two.
const SHARED = ["Always stop and ask the person before", "Standing rules"];
export const ROLES = {
  any: SHARED,
  planner: [...SHARED, "Needs you"],
  builder: [...SHARED, "Code"],
  reviewer: [...SHARED, "Code"],
  coordinator: [...SHARED, "Needs you"],
};

const MAX_LEAD = 200;
const MAX_TEXT = 160;
// Repo text goes into a session's context: no control characters, and no run of = that could forge a marker line.
export const plain = (text) => String(text).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/={2,}/g, (m) => m.split("").join(" ")).trim();
const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** Data from a record, quoted so it reads as data and can't pass for a rule or a marker. */
export const quote = (text) => JSON.stringify(cut(plain(text ?? ""), MAX_TEXT));

/** The body of each `## ` section of a Markdown file, by its title. */
export function sections(md) {
  const out = new Map();
  for (const part of md.split(/^## /m).slice(1)) {
    const at = part.indexOf("\n");
    out.set(part.slice(0, at < 0 ? undefined : at).trim(), at < 0 ? "" : part.slice(at + 1));
  }
  return out;
}

/** One line per top-level item of a section: its bold lead, else its first sentence. */
export function leads(body) {
  return body.split("\n").filter((line) => /^(?:\d+\.|-) /.test(line)).map((line) => {
    const item = line.replace(/^(?:\d+\.|-) /, "");
    // A bold sentence is the lead. A bold label ("**Ping** with …") runs on to the end of its sentence.
    const bold = item.match(/^\*\*(.+?)\*\*/);
    const rest = bold ? item.slice(bold[0].length) : item;
    const sentence = rest.match(/^.*?[.?!:;](?=\s|$)/)?.[0] ?? rest;
    const lead = bold && /[.?!:]$/.test(bold[1]) ? bold[1] : `${bold?.[1] ?? ""}${sentence}`;
    return `${line.match(/^\d+\./)?.[0] ?? "-"} ${cut(plain(lead.replaceAll("**", "")), MAX_LEAD)}`;
  });
}

/** The role's rules digest: { role, hash, lines }. The hash covers the whole text of each section, not only the leads. */
export function rulesDigest(root, role) {
  const titles = ROLES[role];
  if (!titles) throw new Error(`no role ${role}: use ${Object.keys(ROLES).join(", ")}`);
  const file = join(root, "AGENTS.md");
  const all = sections(existsSync(file) ? readFileSync(file, "utf8") : "");
  const hash = createHash("sha256").update(role);
  const lines = [];
  for (const title of titles) {
    const body = all.get(title);
    hash.update(`\n## ${title}\n${body ?? "(missing)"}`);
    lines.push(`${title}:`, ...(body === undefined ? ["- (this section is missing from AGENTS.md)"] : leads(body)));
  }
  return { role, hash: hash.digest("hex").slice(0, 12), lines };
}

const git = (root, args) => {
  try { return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim(); } catch { return ""; }
};

/** The commit that last changed a file, with "+edits" when the checkout changes it since. */
function revision(root, path) {
  const commit = git(root, ["log", "-1", "--format=%h", "--", path]);
  const edited = git(root, ["status", "--porcelain", "--", path]) !== "";
  return commit ? `${commit}${edited ? "+edits" : ""}` : "uncommitted";
}

const REPLACES = /Replaces decision (\d+(?:-\d+)?)(?![-0-9])/g;

/** Every decision: files in docs/decisions/ and rows of the table in docs/decisions.md, each { id, path, text, summary }. */
function allDecisions(root) {
  const out = [];
  const dir = join(root, "docs", "decisions");
  for (const name of existsSync(dir) ? readdirSync(dir).filter((n) => /^\d+-\d+\.md$/.test(n)).sort() : []) {
    const text = readFileSync(join(dir, name), "utf8");
    out.push({ id: name.slice(0, -3), path: `docs/decisions/${name}`, text, summary: text.match(/^- \*\*Decision:\*\*\s*(.*)$/m)?.[1] ?? "" });
  }
  const table = join(root, "docs", "decisions.md");
  for (const line of existsSync(table) ? readFileSync(table, "utf8").split("\n") : []) {
    const row = line.match(/^\| (\d+) \| [^|]* \| ([^|]*) \|/);
    if (row) out.push({ id: row[1], path: "docs/decisions.md", text: line, summary: row[2] });
  }
  return out;
}

/**
 * The decisions that govern an issue: its own files (`<issue>-<n>`) and any decision that names `#<issue>`. A replaced
 * one is listed only as replaced, and the one that replaces it, at the end of the chain, is cited with its revision.
 */
export function governing(root, issue) {
  if (!issue) return [];
  const all = allDecisions(root);
  const byId = new Map(all.map((d) => [d.id, d]));
  const replacedBy = new Map();
  for (const d of all) for (const m of d.text.matchAll(REPLACES)) if (m[1] !== d.id) replacedBy.set(m[1], d.id);
  const latest = (id, seen = new Set()) => (replacedBy.has(id) && !seen.has(id) ? latest(replacedBy.get(id), seen.add(id)) : id);
  const names = new RegExp(`#${issue}(?![0-9])`);
  const picked = all.filter((d) => d.id.startsWith(`${issue}-`) || names.test(d.text));
  const out = new Map();
  for (const d of picked) {
    const now = latest(d.id);
    if (now !== d.id) out.set(d.id, { id: d.id, replacedBy: now });
    const current = byId.get(now);
    if (current && !out.has(now)) out.set(now, { id: now, rev: revision(root, current.path), summary: current.summary });
  }
  return [...out.values()];
}

/**
 * The issue the checkout's branch is for (feat/<n>-…), or null. The same pattern as orphans.mjs's issueFromBranch,
 * not imported: orphans.mjs loads the GitHub readers, and the reload must load nothing that can reach the network.
 */
export const currentIssue = (root) => git(root, ["branch", "--show-current"]).match(/^[\w-]+\/(\d+)[-_]/)?.[1] ?? null;
