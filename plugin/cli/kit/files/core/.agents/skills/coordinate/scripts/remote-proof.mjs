#!/usr/bin/env node
// Proof that a remote job did its work (#2432). A cloud or remote job's own "ok" proves nothing: jobs reported ok with
// no pull request and no push, and the loop counted them as done. After every remote job, one REST read of the forge
// decides instead:
//   node remote-proof.mjs build --issue <n> --repo <owner>/<repo> [--app <name>] [--log <file>] [--dry-run]
//       proved: an open pull request from feat/<n>-* (or fix/<n>-*). Exit 0.
//       not proved: the job is failed, the claim is released (agent-working and status:in-progress off,
//       status:ready on) and the issue gets a comment saying why. Exit 1. --dry-run changes nothing on GitHub.
//   node remote-proof.mjs fix --pr <n> --start <sha> --repo <owner>/<repo>
//       "fix" when the pull request's head moved from <sha> (exit 0), "no-op" when it didn't (exit 1): a no-op is
//       never counted as a fix round.
//   node remote-proof.mjs route --app <name> [--log <file>]
//       "local" when more than 30% of the app's remote builds in the last hour failed proof, over 6 or more runs;
//       else "cloud". Exit 0 either way.
// Every build check appends one line to the log (default .onrails/remote-proof.jsonl, gitignored), which route reads.
// Exit 2 on a usage or API error: no proof either way, so nothing is released or logged.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const WINDOW_MS = 60 * 60 * 1000;
export const MIN_RUNS = 6;
export const MAX_FAIL_SHARE = 0.3;
const DEFAULT_LOG = ".onrails/remote-proof.jsonl";
const CLAIM_LABELS = ["agent-working", "status:in-progress"];
const READY_LABEL = "status:ready";

/** The open pull request from the issue's branch (feat/<n>-* or fix/<n>-*), or null. */
export function buildProof(issue, pulls) {
  const prefixes = [`feat/${issue}-`, `fix/${issue}-`];
  return (
    pulls.find((pr) => pr.state === "open" && prefixes.some((p) => String(pr.head?.ref ?? "").startsWith(p))) ?? null
  );
}

/** "fix" when the head moved from startSha, "no-op" when it didn't. */
export function fixProof(startSha, pull) {
  return pull.head?.sha && pull.head.sha !== startSha ? "fix" : "no-op";
}

/** "local" when the app's remote builds in the last hour failed proof too often, else "cloud". */
export function route(app, runs, now = Date.now()) {
  const recent = runs.filter(
    (r) => r.app === app && r.kind === "build" && now - Date.parse(r.at) <= WINDOW_MS && Date.parse(r.at) <= now,
  );
  if (recent.length < MIN_RUNS) return "cloud";
  const failed = recent.filter((r) => r.proved !== true).length;
  return failed / recent.length > MAX_FAIL_SHARE ? "local" : "cloud";
}

/** The comment posted on an issue whose remote build left no proof. */
export function releaseComment(issue) {
  return [
    `Remote build failed proof: the job reported ok, but no open pull request from \`feat/${issue}-*\` exists.`,
    "The job is recorded as failed, the claim is released and this issue is back in ready.",
    "",
    "— agent post (remote-proof.mjs, #2432)",
  ].join("\n");
}

/** Runs the build check through `api(path, { method, fields })`. Returns { proved, pr }. */
export function checkBuild({ issue, repo, api, dryRun = false }) {
  const pulls = api(`repos/${repo}/pulls?state=open&per_page=100`);
  const pr = buildProof(issue, pulls);
  if (pr || dryRun) return { proved: Boolean(pr), pr };
  for (const label of CLAIM_LABELS) {
    try {
      api(`repos/${repo}/issues/${issue}/labels/${encodeURIComponent(label)}`, { method: "DELETE" });
    } catch (error) {
      // A label already gone is fine: the claim is released either way.
      if (!/404|Not Found|Label does not exist/i.test(String(error?.message))) throw error;
    }
  }
  api(`repos/${repo}/issues/${issue}/labels`, { method: "POST", fields: { "labels[]": READY_LABEL } });
  api(`repos/${repo}/issues/${issue}/comments`, { method: "POST", fields: { body: releaseComment(issue) } });
  return { proved: false, pr: null };
}

/** Reads the log's runs. A missing log is no runs; a bad line is skipped. */
export function readRuns(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return text.split("\n").flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line)] : [];
    } catch {
      return []; // A torn or hand-edited line proves nothing either way.
    }
  });
}

function ghApi(path, { method = "GET", fields = {} } = {}) {
  const args = ["api", "-X", method, path];
  for (const [key, value] of Object.entries(fields)) args.push("-f", `${key}=${value}`);
  const out = execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return out.trim() ? JSON.parse(out) : null;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg.startsWith("--") && i + 1 < rest.length) opts[arg.slice(2)] = rest[++i];
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

const USAGE = "usage: remote-proof.mjs build --issue <n> --repo <owner>/<repo> [--app <name>] [--log <file>] [--dry-run]\n" +
  "       remote-proof.mjs fix --pr <n> --start <sha> --repo <owner>/<repo>\n" +
  "       remote-proof.mjs route --app <name> [--log <file>]";

/** The CLI. Returns the exit code. */
export function main(argv, { api = ghApi, log = (line) => process.stdout.write(`${line}\n`), now = Date.now } = {}) {
  const opts = parseArgs(argv);
  const file = opts.log ?? DEFAULT_LOG;
  const repoOk = /^[\w.-]+\/[\w.-]+$/.test(opts.repo ?? "");
  if (opts.command === "build" && /^\d+$/.test(opts.issue ?? "") && repoOk) {
    const { proved, pr } = checkBuild({ issue: opts.issue, repo: opts.repo, api, dryRun: opts.dryRun });
    if (!opts.dryRun) {
      mkdirSync(dirname(file), { recursive: true });
      const row = { at: new Date(now()).toISOString(), app: opts.app ?? opts.repo, kind: "build", issue: Number(opts.issue), proved };
      appendFileSync(file, `${JSON.stringify(row)}\n`);
    }
    log(proved ? `proved: #${pr.number} from ${pr.head.ref}` : `failed: no open pull request from feat/${opts.issue}-*${opts.dryRun ? " (dry run: nothing released)" : "; claim released, back in ready"}`);
    return proved ? 0 : 1;
  }
  if (opts.command === "fix" && /^\d+$/.test(opts.pr ?? "") && /^[0-9a-f]{7,40}$/.test(opts.start ?? "") && repoOk) {
    const result = fixProof(opts.start, api(`repos/${opts.repo}/pulls/${opts.pr}`));
    log(result === "fix" ? "fix: the head moved" : "no-op: the head did not move; not a fix round");
    return result === "fix" ? 0 : 1;
  }
  if (opts.command === "route" && opts.app) {
    log(route(opts.app, readRuns(file), now()));
    return 0;
  }
  throw new Error(USAGE);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`remote-proof: ${error.message}`);
    process.exitCode = 2;
  }
}
