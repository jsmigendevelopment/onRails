// #4120: the saved run record the MVP proof scripts (prove, built, merged, readback) read, and the git and ticket
// helpers they share. A run directory holds run.json, an originals/ folder with each ready ticket as it stood before
// either build started, and (usually) the disposable repo the run built in. Reads only; never writes the repo.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** A run record that can't be used: the scripts print its message and exit 2. */
export class RunError extends Error {}

const SHA = /^[0-9a-f]{40}$/;

/** Runs git in `repo`; returns trimmed stdout, or throws RunError with git's own message. */
export function git(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new RunError(`git ${args.join(" ")}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

/** True when git exits 0: for yes/no questions such as merge-base --is-ancestor. */
export function gitOk(repo, ...args) {
  return spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" }).status === 0;
}

/** The file's text at `rev`, or null when the revision has no such file. */
export function show(repo, rev, path) {
  const r = spawnSync("git", ["-C", repo, "show", `${rev}:${path}`], { encoding: "utf8" });
  return r.status === 0 ? r.stdout : null;
}

const needSha = (value, what) => {
  if (!SHA.test(String(value ?? ""))) throw new RunError(`${what} is not a full 40-character sha: ${JSON.stringify(value ?? null)}`);
  return value;
};

/** Loads <dir>/run.json and checks its shape. The repo path may be relative to the run directory. */
export function loadRun(dir) {
  const file = join(dir, "run.json");
  if (!existsSync(file)) throw new RunError(`no run.json in ${dir}`);
  let run;
  try {
    run = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new RunError(`run.json isn't JSON: ${error.message}`);
  }
  for (const key of ["pitch", "session", "startedAt", "endedAt", "repo"]) {
    if (typeof run[key] !== "string" || !run[key].trim()) throw new RunError(`run.json has no ${key}`);
  }
  needSha(run.start, "start");
  needSha(run.plan?.rev, "plan.rev");
  if (typeof run.plan?.path !== "string") throw new RunError("run.json has no plan.path");
  if (!Array.isArray(run.tickets) || !run.tickets.length) throw new RunError("run.json has no tickets");
  for (const [i, t] of run.tickets.entries()) {
    if (typeof t?.id !== "string" || typeof t?.file !== "string") throw new RunError(`ticket ${i + 1} has no id or file`);
  }
  const repo = isAbsolute(run.repo) ? run.repo : resolve(dir, run.repo);
  if (!existsSync(repo)) throw new RunError(`the run's repo ${run.repo} doesn't exist`);
  return { ...run, dir, repo, main: run.main ?? "main" };
}

/** The original ready ticket saved before the builds: originals/<file name>, or null when it wasn't kept. */
export function original(run, ticket) {
  const file = join(run.dir, "originals", basename(ticket.file));
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

/** Splits "a, b" lists the ticket format uses. */
const items = (text) => String(text ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** Parses a local issue file (`issues` skill format): status, plan task, files and acceptance checks. */
export function parseTicket(text) {
  const line = (name) => text.match(new RegExp(`^${name}:\\s*(.*)$`, "m"))?.[1].trim() ?? null;
  const acceptance = text.split(/^## Acceptance\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  const checks = [...acceptance.matchAll(/^- \[[ x]\] (.+)$/gm)].map((m) => m[1].trim());
  return {
    title: text.match(/^# (.+)$/m)?.[1].trim() ?? "",
    status: line("Status")?.split(/\s/)[0] ?? null,
    plan: line("Plan"),
    files: items(line("Files")),
    checks,
  };
}

/** The id of an acceptance check: the text before its first colon ("AC-1: WHEN ..." is AC-1). */
export const checkId = (check) => String(check).split(":")[0].trim();

/** The plan JSON at its recorded revision, or throws RunError. */
export function loadPlan(run) {
  const text = show(run.repo, run.plan.rev, run.plan.path);
  if (text === null) throw new RunError(`${run.plan.path} isn't in ${run.plan.rev.slice(0, 12)}`);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new RunError(`${run.plan.path} isn't JSON: ${error.message}`);
  }
}

/** Runs fn(dir) in a clean, detached worktree of `rev`, then removes it, so the run's own checkout is never touched. */
export function withWorktree(repo, rev, fn) {
  const dir = mkdtempSync(join(tmpdir(), "mvp-wt-"));
  git(repo, "worktree", "add", "--detach", "--quiet", dir, rev);
  try {
    return fn(dir);
  } finally {
    git(repo, "worktree", "remove", "--force", dir);
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Replaces machine paths in printed text so the PR shows no home or temp folders. */
export function sanitize(text, paths) {
  let out = String(text);
  for (const [path, label] of paths) if (path) out = out.split(path).join(label);
  return out;
}

/** Prints the result lines and returns the exit code: 0 all pass, 1 something failed or is incomplete. */
export function report(title, rows) {
  const lines = [`## ${title}`, ...rows.map((r) => `- ${r.ok ? "pass" : r.incomplete ? "incomplete" : "FAIL"} · ${r.text}`)];
  return { ok: rows.every((r) => r.ok), incomplete: rows.some((r) => r.incomplete), text: `${lines.join("\n")}\n` };
}

/** Shared CLI wrapper: <run-dir> [--json]; exit 2 on a bad record, 1 on a failed check, 0 when every check passes. */
export function cli(url, check) {
  if (!isMainModule(url)) return;
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir) {
    process.stderr.write(`usage: ${basename(fileURLToPath(url))} <run-dir> [--json]\n`);
    process.exitCode = 2;
    return;
  }
  try {
    const result = check(loadRun(resolve(dir)));
    process.stdout.write(args.includes("--json") ? `${JSON.stringify(result, null, 2)}\n` : result.text);
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}

/** True when node started this file, also through a symlink (as in plan-passes.mjs). */
function isMainModule(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}
