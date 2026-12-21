#!/usr/bin/env node
// #2934 slice 3 (#2861): verifies the committed plugin bundle of one exact revision, in the checkout as it stands.
// Nothing is generated or rebuilt first, so a broken commit can't be hidden by a fresh bundle, and a result names the
// one SHA it proves, so it can't be reused for another head. Steps, in order:
//   1. the checkout's HEAD must be the requested full SHA (`sha-mismatch`; no check runs for another head);
//   2. the checkout must be clean, untracked files included (`dirty-checkout`; the files on disk aren't the commit);
//   3. the four current check commands run directly, each one recorded with its exit and timestamps, even after an
//      earlier one fails: sync-skills --check, bundle:check, versions:check and readme:check (`check-failed`, or
//      `check-skipped` when a command's script is missing from the checkout);
//   4. HEAD and the full status are compared with step 1's (`checkout-changed` if any command wrote the checkout).
// Every failed step is listed in `failures`; the result is successful only with none. Reads only: it never writes,
// commits, pushes or opens a PR.
//   node scripts/lean/verify-bundle.mjs [--json] [--repo <dir>] <full sha>
// Output (--json): { repository, repo, branch, requested, sha, tree, manifest, ok, failures: [{ cause, detail }],
//   commands: [{ name, command, cwd, status: "passed"|"failed"|"skipped"|"not-run", exit, signal, detail, startedAt,
//   finishedAt }], checkout: { before, after, unchanged }, startedAt, finishedAt }
// Exit 0: verified. Exit 1: unsuccessful (the failures say why). Exit 2: bad arguments or not a git checkout.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "usage: verify-bundle.mjs [--json] [--repo <dir>] <full sha>";
const MANIFEST = "plugin/cli/kit/manifest.json";
const TIMEOUT_MS = 120_000;
// The current commands, as the repo runs them: sync from the root, the three npm scripts from cli/ (cli/package.json).
// `script` is the file that must exist in the checkout; a missing one is a skipped check, never a pass.
export const CHECKS = [
  { name: "sync-skills --check", cwd: ".", script: "scripts/sync-skills.mjs", args: ["scripts/sync-skills.mjs", "--check"] },
  { name: "bundle:check", cwd: "cli", script: "cli/scripts/bundle.mjs", args: ["scripts/bundle.mjs", "--check"] },
  { name: "versions:check", cwd: "cli", script: "cli/scripts/versions.mjs", args: ["scripts/versions.mjs", "--check"] },
  { name: "readme:check", cwd: "cli", script: "scripts/npm-readme.mjs", args: ["../scripts/npm-readme.mjs", "--check"] },
];

/** Thrown for arguments or a folder that can't be verified at all, so the CLI exits 2 instead of reporting a cause. */
export class UsageError extends Error {}

function run(cmd, args, cwd) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"]) delete env[key];
  const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: TIMEOUT_MS });
  return { ok: r.status === 0, status: r.status, signal: r.signal, raw: r.stdout ?? "", out: (r.stdout ?? "").trim(), err: ((r.stderr ?? "") || (r.error?.message ?? "")).trim() };
}
const git = (cwd, ...args) => run("git", args, cwd);
const lastLines = (text, n = 8) => text.split("\n").filter(Boolean).slice(-n).join("\n");

/** HEAD and the full porcelain status, untracked files included: what must not change while the checks run. */
function snapshot(repo) {
  const head = git(repo, "rev-parse", "HEAD");
  const status = git(repo, "status", "--porcelain=v1", "--untracked-files=all", "--no-renames");
  if (!head.ok || !status.ok) throw new Error(`git failed in ${repo}: ${head.err || status.err}`);
  return { head: head.out, status: status.raw.split("\n").filter(Boolean) };
}

/** sha256 of the manifest as committed at sha, or null when the commit has none. */
function manifestDigest(repo, sha) {
  const r = git(repo, "show", `${sha}:${MANIFEST}`);
  return r.ok ? `sha256:${createHash("sha256").update(r.raw).digest("hex")}` : null;
}

function runCheck(repo, check) {
  const entry = { name: check.name, command: `node ${check.args.join(" ")}`, cwd: check.cwd, status: "skipped", exit: null, signal: null, detail: null, startedAt: new Date().toISOString(), finishedAt: null };
  if (!existsSync(join(repo, check.script))) entry.detail = `${check.script} is missing`;
  else {
    const r = run(process.execPath, check.args, join(repo, check.cwd));
    Object.assign(entry, { status: r.ok ? "passed" : "failed", exit: r.status, signal: r.signal, detail: lastLines(r.err || r.out) || null });
  }
  entry.finishedAt = new Date().toISOString();
  return entry;
}

/** Verifies the checkout at repo against the requested SHA and returns the report. Never writes the checkout. */
export function verifyBundle({ repo = process.cwd(), requested } = {}) {
  if (!requested || !/^[0-9a-f]{40}$/i.test(requested)) throw new UsageError(USAGE);
  if (!existsSync(repo)) throw new UsageError(`no such folder: ${repo}`);
  const root = git(repo, "rev-parse", "--show-toplevel");
  if (!root.ok) throw new UsageError(`not a git checkout: ${repo}`);
  const dir = root.out;
  const startedAt = new Date().toISOString();
  const before = snapshot(dir);
  const branch = git(dir, "symbolic-ref", "--quiet", "--short", "HEAD");
  const origin = git(dir, "remote", "get-url", "origin");
  const report = {
    repository: origin.ok ? origin.out : null, repo: dir, branch: branch.ok ? branch.out : null,
    requested: requested.toLowerCase(), sha: before.head, tree: git(dir, "rev-parse", "HEAD^{tree}").out,
    manifest: manifestDigest(dir, before.head), ok: false, failures: [], commands: [],
    checkout: { before, after: null, unchanged: false }, startedAt, finishedAt: null,
  };
  const fail = (cause, detail) => report.failures.push({ cause, detail });
  if (report.sha !== report.requested) fail("sha-mismatch", `requested ${report.requested}, the checkout is at ${report.sha}`);
  if (before.status.length) fail("dirty-checkout", before.status.join("\n"));
  for (const check of CHECKS) {
    if (report.failures.length) {
      report.commands.push({ name: check.name, command: `node ${check.args.join(" ")}`, cwd: check.cwd, status: "not-run", exit: null, signal: null, detail: null, startedAt: null, finishedAt: null });
      continue;
    }
    report.commands.push(runCheck(dir, check));
  }
  for (const c of report.commands) {
    if (c.status === "failed") fail("check-failed", `${c.name} exited ${c.exit ?? c.signal}${c.detail ? `\n${c.detail}` : ""}`);
    if (c.status === "skipped") fail("check-skipped", `${c.name}: ${c.detail}`);
  }
  report.checkout.after = snapshot(dir);
  report.checkout.unchanged = JSON.stringify(report.checkout.after) === JSON.stringify(before);
  if (!report.checkout.unchanged) fail("checkout-changed", [report.checkout.after.head, ...report.checkout.after.status].join("\n"));
  report.ok = report.failures.length === 0;
  report.finishedAt = new Date().toISOString();
  return report;
}

/** The report as plain lines for a person. */
export function format(report) {
  const lines = [
    `repository: ${report.repository ?? "(no origin)"} (${report.repo})`,
    `branch: ${report.branch ?? "(detached)"}`,
    `requested: ${report.requested}`,
    `checkout: ${report.sha} (tree ${report.tree})`,
    `manifest: ${report.manifest ?? "none"}`,
    ...report.commands.map((c) => `  ${c.status.padEnd(7)} ${c.name}${c.exit === null ? "" : ` (exit ${c.exit})`}${c.startedAt ? ` ${c.startedAt} → ${c.finishedAt}` : ""}`),
    `result: ${report.ok ? "verified" : "unsuccessful"}`,
  ];
  for (const f of report.failures) lines.push(`cause: ${f.cause}`, ...String(f.detail ?? "").split("\n").filter(Boolean).map((l) => `  ${l}`));
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = { json: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") opts.json = true;
    else if (a === "--repo") {
      if (argv[i + 1] === undefined) throw new UsageError(USAGE);
      opts.repo = argv[++i];
    } else if (a.startsWith("-")) throw new UsageError(USAGE);
    else rest.push(a);
  }
  if (rest.length !== 1) throw new UsageError(USAGE);
  return { ...opts, repo: resolve(opts.repo ?? process.cwd()), requested: rest[0] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const report = verifyBundle(opts);
    process.stdout.write((opts.json ? JSON.stringify(report, null, 2) : format(report)) + "\n");
    process.exitCode = report.ok ? 0 : 1;
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
