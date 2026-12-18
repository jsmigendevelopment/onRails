// The health check's collector (#2393). No model: it reads each project over REST (`gh api`, never GraphQL), local
// process status and the PM's log, then writes snapshot.json and, last of all, last-sweep.json.
//   node health-collect.mjs [--projects <file>]      default <state dir>/projects.json
// projects.json: { "interval_min": 10, "projects": [{ "name", "repo": "<owner/repo>",
//   "processes": { "pm": "<pgrep -f pattern>", "merger": "...", "worker": "..." }, "pm_log": "<path>", "paused_file": "<path>" }] }
// Proof the sweep finished: last-sweep.json is written only after every project was tried, so a sweep killed halfway
// leaves it as it was, and `health.mjs check` prints `sweep overdue` after two intervals. A read that fails becomes
// `<field>_error: { since }` (kept from the last snapshot while it keeps failing), never an empty list.
// Run it from cron or a system timer, outside every agent session, so it can't fail together with them.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { STUCK_AGE_H, STUCK_LABELS, appendAction, args, now, readJson, stateDir } from "./health.mjs";

const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi;

/** The issue numbers a PR body closes. */
export const closesOf = (body) => [...(body || "").matchAll(CLOSES)].map((m) => Number(m[1]));

function gh(path) {
  return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
}

/** Runs one read; a failure becomes an error record that keeps the first failure's time. */
function tryRead(read, prevError, at, repo) {
  try {
    return { value: read() };
  } catch (error) {
    const text = `${error.stderr || ""} ${error.message}`;
    if (/rate limit/i.test(text)) appendAction({ repo, action: "collect", outcome: "rate-limit" });
    return { error: { since: prevError?.since || at } };
  }
}

/** Review and status facts for a PR the doctor may act on: the approved and green heads, and open findings. */
function verdicts(repo, pr) {
  const reviews = gh(`repos/${repo}/pulls/${pr.number}/reviews?per_page=100`);
  const decided = reviews.filter((r) => r.state === "APPROVED" || r.state === "CHANGES_REQUESTED");
  const lastApproval = decided.filter((r) => r.state === "APPROVED").at(-1);
  const status = gh(`repos/${repo}/commits/${pr.head_sha}/status`);
  return {
    approved_sha: lastApproval?.commit_id ?? null,
    green_sha: status.state === "success" ? pr.head_sha : null,
    findings: decided.at(-1)?.state === "CHANGES_REQUESTED" && decided.at(-1).commit_id === pr.head_sha,
  };
}

function openPrs(repo, t) {
  return gh(`repos/${repo}/pulls?state=open&per_page=100`).map((raw) => {
    const pr = {
      number: raw.number, title: raw.title, created_at: raw.created_at, updated_at: raw.updated_at,
      labels: raw.labels.map((l) => l.name), head_sha: raw.head.sha, closes: closesOf(raw.body),
    };
    const old = (t - Date.parse(pr.created_at)) / 3600_000 > STUCK_AGE_H;
    return old || pr.labels.some((l) => STUCK_LABELS.includes(l)) ? { ...pr, ...verdicts(repo, pr) } : pr;
  });
}

function merged(repo) {
  return gh(`repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=50`)
    .filter((pr) => pr.merged_at)
    .map((pr) => ({ number: pr.number, merged_at: pr.merged_at, closes: closesOf(pr.body) }))
    .sort((a, b) => b.merged_at.localeCompare(a.merged_at));
}

function processState(pattern) {
  const run = spawnSync("pgrep", ["-f", pattern], { stdio: "ignore" });
  return run.status === 0 ? "running" : run.status === 1 ? "stopped" : "unknown";
}

function lastLine(file) {
  const lines = readFileSync(file, "utf8").split("\n").filter((l) => l.trim());
  return (lines.at(-1) || "").slice(0, 160);
}

/** One project's snapshot row. Each source is read on its own, so one failure leaves the others. */
export function collectProject(cfg, prev, at, t) {
  const row = { name: cfg.name, repo: cfg.repo, paused: Boolean(cfg.paused_file && existsSync(cfg.paused_file)) };
  const reads = {
    prs: () => openPrs(cfg.repo, t),
    merged: () => merged(cfg.repo),
    ready: () => gh(`repos/${cfg.repo}/issues?state=open&labels=status:ready&per_page=100`).filter((i) => !i.pull_request).length,
  };
  if (cfg.pm_log) reads.pm_log = () => lastLine(cfg.pm_log);
  for (const [field, read] of Object.entries(reads)) {
    const got = tryRead(read, prev?.[`${field}_error`], at, cfg.repo);
    if (got.error) row[`${field}_error`] = got.error;
    else row[field] = got.value;
  }
  if (row.merged) row.last_merge_at = row.merged[0]?.merged_at ?? null;
  row.processes = Object.fromEntries(Object.entries(cfg.processes || {}).map(([role, pattern]) => [role, processState(pattern)]));
  return row;
}

function writeAtomic(file, data) {
  writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2) + "\n");
  renameSync(`${file}.tmp`, file);
}

/** One full sweep: every project, then the snapshot, then the proof it finished. */
export function sweep(config, dir = stateDir()) {
  const t = now();
  const at = new Date(t).toISOString();
  const prev = readJson(join(dir, "snapshot.json"));
  const projects = config.projects.map((cfg) => collectProject(cfg, prev?.projects?.find((p) => p.name === cfg.name), at, t));
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, "snapshot.json"), { at, interval_min: config.interval_min ?? 10, projects });
  const notRead = projects.flatMap((p) => Object.keys(p).filter((k) => k.endsWith("_error")).map((k) => `${p.name} ${k.slice(0, -6)}`));
  writeAtomic(join(dir, "last-sweep.json"), { at, rows: projects.length, not_read: [...new Set(notRead)] });
  return projects.length;
}

function main(argv) {
  const a = args(argv);
  const file = typeof a.projects === "string" ? a.projects : join(stateDir(), "projects.json");
  const config = readJson(file);
  if (!config?.projects) {
    console.error(`health-collect.mjs: no projects list at ${file}`);
    return 2;
  }
  console.log(`swept ${sweep(config)} projects`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
