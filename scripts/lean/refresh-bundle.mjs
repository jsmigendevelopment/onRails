#!/usr/bin/env node
// #2934 slice 2 (#2861): reproduces and refreshes the combined plugin bundle for one revision in a disposable checkout,
// so the integration job can see what one refresh would commit before anything lands. The source checkout is only
// read: a shared clone in a temporary folder takes the input revision, and the repo's own generator runs there.
// Steps, in order. The first failure ends the run with a cause and no eligible refresh:
//   1. resolve the input revision (and, with --expect, require it to still be the snapshotted SHA: `base-moved`);
//   2. check out a clean copy (`dirty-checkout` if the copy is not clean before generation);
//   3. `node scripts/sync-skills.mjs --check` (`sync-failed`: a source and its mirror disagree, so the source owner
//      fixes it, not the integration job);
//   4. `node cli/scripts/bundle.mjs`, the generator itself (`generator-failed`);
//   5. every changed, added or deleted path must sit under plugin/cli/ (`unrelated-output` names the others);
//   6. commit the result in the copy only, run the generator again and require zero changed paths, added ones
//      included (`not-repeatable`);
//   7. resolve the revision again in the source checkout (`base-moved` if it moved while the refresh ran).
// No drift after step 5 is status `current`: nothing to refresh. Never pushes, opens a PR or writes the source checkout.
//   node scripts/lean/refresh-bundle.mjs [--json] [--repo <dir>] [--expect <sha>] [--keep] <revision>
// Output (--json): { repo, revision, input: { sha, tree }, status: "refresh"|"current"|"ineligible", eligible, cause,
//   detail, changed: [{ status: "M"|"A"|"D", path }], result: { sha, tree, manifest } | null, repeat: [paths],
//   checkout (with --keep), startedAt, finishedAt }
// Exit 0: refresh or current. Exit 1: ineligible (the cause says why). Exit 2: bad arguments or an unknown revision.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "usage: refresh-bundle.mjs [--json] [--repo <dir>] [--expect <sha>] [--keep] <revision>";
const ALLOWED = "plugin/cli/";
const MANIFEST = "plugin/cli/kit/manifest.json";
const SYNC = ["scripts/sync-skills.mjs", "--check"];
const GENERATE = ["cli/scripts/bundle.mjs"];
// The copy's commits are local scaffolding: no hooks, no signing, a fixed identity, so a run never depends on the
// caller's git config (a global hooksPath would otherwise run push and commit hooks inside the copy).
const GIT_FLAGS = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", "-c", "user.name=refresh-bundle", "-c", "user.email=refresh-bundle@localhost"];

/** Thrown for a revision or folder that can't be read, so the CLI exits 2 instead of reporting a cause. */
export class UsageError extends Error {}

function run(cmd, args, cwd) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"]) delete env[key];
  const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, raw: r.stdout ?? "", out: (r.stdout ?? "").trim(), err: ((r.stderr ?? "") || (r.error?.message ?? "")).trim() };
}
const git = (cwd, ...args) => run("git", [...GIT_FLAGS, ...args], cwd);
const node = (cwd, args) => run(process.execPath, args, cwd);
const lastLines = (text, n = 8) => text.split("\n").filter(Boolean).slice(-n).join("\n");

/** Changed, added and deleted paths of a work tree against its HEAD, untracked files included, sorted by path. */
export function changedPaths(dir) {
  const r = git(dir, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames");
  if (!r.ok) throw new Error(`git status failed in the copy: ${r.err}`);
  return r.raw.split("\0").filter(Boolean).map((entry) => {
    const code = entry.slice(0, 2), path = entry.slice(3);
    return { status: code === "??" || code.includes("A") ? "A" : code.includes("D") ? "D" : "M", path };
  }).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function resolveRev(repo, rev) {
  const r = git(repo, "rev-parse", "--verify", "--quiet", `${rev}^{commit}`);
  return r.ok ? r.out : null;
}

/** Runs one refresh and returns its report. Writes only inside a temporary folder, removed unless keep is set. */
export function refreshBundle({ repo = process.cwd(), revision, expect, keep = false } = {}) {
  if (!revision) throw new UsageError(USAGE);
  if (!existsSync(repo)) throw new UsageError(`no such folder: ${repo}`);
  const root = git(repo, "rev-parse", "--show-toplevel");
  if (!root.ok) throw new UsageError(`not a git checkout: ${repo}`);
  const sha = resolveRev(root.out, revision);
  if (!sha) throw new UsageError(`unknown revision: ${revision}`);
  const report = {
    repo: root.out, revision, input: { sha, tree: git(root.out, "rev-parse", `${sha}^{tree}`).out },
    status: "ineligible", eligible: false, cause: null, detail: null, changed: [], result: null, repeat: [],
    startedAt: new Date().toISOString(), finishedAt: null,
  };
  const stop = (cause, detail) => Object.assign(report, { status: "ineligible", eligible: false, cause, detail, result: null });
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "onrails-refresh-")));
  try {
    if (expect && !sha.startsWith(expect.toLowerCase())) return stop("base-moved", `${revision} is ${sha}, not the snapshot ${expect}`);
    steps(report, root.out, dir, stop);
    if (report.cause === null && sha !== resolveRev(root.out, revision)) stop("base-moved", `${revision} moved from ${sha} while the refresh ran`);
    return report;
  } finally {
    report.finishedAt = new Date().toISOString();
    if (keep) report.checkout = dir;
    else rmSync(dir, { recursive: true, force: true });
  }
}

function steps(report, repo, dir, stop) {
  const { sha } = report.input;
  const clone = git(tmpdir(), "clone", "--quiet", "--shared", "--no-checkout", repo, dir);
  if (!clone.ok) return stop("checkout-failed", lastLines(clone.err));
  const checkout = git(dir, "checkout", "--quiet", "--detach", sha);
  if (!checkout.ok) return stop("checkout-failed", lastLines(checkout.err));
  const before = changedPaths(dir);
  if (before.length) return stop("dirty-checkout", before.map((c) => c.path).join("\n"));
  const sync = node(dir, SYNC);
  if (!sync.ok) return stop("sync-failed", lastLines(sync.err || sync.out));
  const gen = node(dir, GENERATE);
  if (!gen.ok) return stop("generator-failed", lastLines(gen.err || gen.out));
  report.changed = changedPaths(dir);
  const unrelated = report.changed.filter((c) => !c.path.startsWith(ALLOWED));
  if (unrelated.length) return stop("unrelated-output", unrelated.map((c) => `${c.status} ${c.path}`).join("\n"));
  if (!report.changed.length) return Object.assign(report, { status: "current", eligible: false, result: { sha, tree: report.input.tree, manifest: digest(dir) } });
  const add = git(dir, "add", "--all", "--", ALLOWED);
  const commit = add.ok && git(dir, "commit", "--quiet", "-m", `Refresh plugin bundle for ${sha}`);
  if (!commit || !commit.ok) return stop("commit-failed", lastLines((commit || add).err));
  const again = node(dir, GENERATE);
  if (!again.ok) return stop("generator-failed", lastLines(again.err || again.out));
  report.repeat = changedPaths(dir).map((c) => `${c.status} ${c.path}`);
  if (report.repeat.length) return stop("not-repeatable", report.repeat.join("\n"));
  const result = { sha: git(dir, "rev-parse", "HEAD").out, tree: git(dir, "rev-parse", "HEAD^{tree}").out, manifest: digest(dir) };
  return Object.assign(report, { status: "refresh", eligible: true, result });
}

function digest(dir) {
  const path = join(dir, MANIFEST);
  return existsSync(path) ? `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}` : null;
}

/** The report as plain lines for a person. */
export function format(report) {
  const lines = [`input: ${report.revision} = ${report.input.sha} (tree ${report.input.tree})`, `status: ${report.status}`];
  if (report.cause) lines.push(`cause: ${report.cause}`, ...String(report.detail ?? "").split("\n").filter(Boolean).map((l) => `  ${l}`));
  if (report.changed.length) lines.push("changed paths:", ...report.changed.map((c) => `  ${c.status} ${c.path}`));
  if (report.result) lines.push(`result: ${report.result.sha} (tree ${report.result.tree})`, `manifest: ${report.result.manifest ?? "none"}`);
  if (report.checkout) lines.push(`checkout kept: ${report.checkout}`);
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = { json: false, keep: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") opts.json = true;
    else if (a === "--keep") opts.keep = true;
    else if (a === "--repo" || a === "--expect") {
      if (argv[i + 1] === undefined) throw new UsageError(USAGE);
      opts[a.slice(2)] = argv[++i];
    } else if (a.startsWith("-")) throw new UsageError(USAGE);
    else rest.push(a);
  }
  if (rest.length !== 1) throw new UsageError(USAGE);
  return { ...opts, repo: resolve(opts.repo ?? process.cwd()), revision: rest[0] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const report = refreshBundle(opts);
    process.stdout.write((opts.json ? JSON.stringify(report, null, 2) : format(report)) + "\n");
    process.exitCode = report.eligible || report.status === "current" ? 0 : 1;
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
