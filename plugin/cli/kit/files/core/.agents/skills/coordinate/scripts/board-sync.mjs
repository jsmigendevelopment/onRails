// `board.mjs sync`: the events that bring the board in line with GitHub (#1176). Pure planning plus the REST reads.
// It writes ids and numbers only, never a title or any text from GitHub, so a hostile title can't reach the board.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { issueFromBranch } from "./orphans.mjs";

const DAY = 864e5;

/** The id of a needs-you event: its own `id`, else a hash of what identifies it (so older events have one too). */
export const askId = (e) => e.id || createHash("sha256").update([e.ts, e.issue, e.pr, e.title, e.link].join("|")).digest("hex").slice(0, 8);

/** One list from `gh api` (REST only), newest first, at most 5 pages of 100. */
export function fetchList(repo, kind) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const rows = JSON.parse(execFileSync("gh", ["api", "-X", "GET", `repos/${repo}/${kind}`, "-f", "state=all", "-f", "sort=updated", "-f", "direction=desc", "-f", "per_page=100", "-f", `page=${page}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
}

export const readList = (file) => JSON.parse(readFileSync(file, "utf8"));

// The number a needs-you row is about: its link (this repo's issue or pull request), else its issue, else its PR.
function target(row, repo) {
  const m = String(row.askLink || "").match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(issues|pull)\/(\d+)\/?$/);
  if (m) return m[1].toLowerCase() === repo.toLowerCase() ? { kind: m[2], number: Number(m[3]) } : undefined;
  return row.issue ? { kind: "issues", number: row.issue } : row.pr ? { kind: "pull", number: row.pr } : undefined;
}

/** Reads both lists, appends the events `sync` writes through `append`, and returns them. */
export function planSync({ repo = "", prsFile, issuesFile, sections, trust, now, append }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("sync needs --repo <owner>/<repo>");
  const prs = prsFile ? readList(prsFile) : fetchList(repo, "pulls");
  const issues = issuesFile ? readList(issuesFile) : fetchList(repo, "issues");
  const prBy = new Map(prs.map((p) => [p.number, p]));
  const issueBy = new Map(issues.filter((i) => !i.pull_request).map((i) => [i.number, i]));
  const plan = [], done = new Set();
  const moved = (row, p) => {
    const link = p.html_url, issue = row.issue;
    if (p.merged_at) plan.push({ ts: p.merged_at, type: "merged", issue, pr: p.number, link });
    else if (p.state === "closed") plan.push({ ts: p.closed_at || now.toISOString(), type: "closed", issue, pr: p.number, link });
    else return;
    done.add(p.number);
  };
  for (const row of [...sections.build, ...sections.review]) if (row.pr && prBy.has(row.pr)) moved(row, prBy.get(row.pr));
  const known = new Set(sections.merged.map((r) => r.pr));
  for (const p of prs) {
    if (!p.merged_at || done.has(p.number) || known.has(p.number) || now - Date.parse(p.merged_at) >= DAY) continue;
    moved({ issue: trustedAuthor(p, trust) ? issueFromBranch(p.head?.ref) : undefined }, p);
  }
  for (const row of [...sections.now, ...sections.waiting]) {
    const t = row.askId && target(row, repo);
    const found = t && (t.kind === "pull" ? prBy : issueBy).get(t.number);
    if (found?.state === "closed") plan.push({ ts: now.toISOString(), type: "resolved", id: row.askId });
  }
  if (plan.length) append(plan.map((e) => JSON.stringify({ host: hostname(), thread: process.env.ONRAILS_THREAD || process.env.ADW_THREAD, ...e })).join("\n") + "\n");
  return plan;
}
