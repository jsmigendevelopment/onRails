#!/usr/bin/env node
// The one merge command (#1902): a merge can't skip the after-gate records check, and it needs no GraphQL.
//   node merge.mjs <pr> --repo <owner>/<name> --sha <sha> [--coordination <n>]
// From your checkout of main, it runs missing-records.mjs <pr> --repo --sha --after-gate (with --coordination when
// given; else missing-records reads the coordination issue from the profile) and shows its list. Only on its exit 0 it
// squash-merges over REST, pinned to <sha>: `PUT repos/<repo>/pulls/<pr>/merge`. It prints the merge commit, then
// reads main's tree and the head's tree and says whether they are the same.
// Exit 0: checked, merged, and main's tree is the head's. 1: the check failed (no merge call made), the merge call
// failed, or main's tree can't be read or differs; the line names which. 2: a usage error, and nothing ran.
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commandFor } from "./command-for.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE = "usage: merge.mjs <pr> --repo <owner>/<name> --sha <40-character lower-case sha> [--coordination <n>]";
const NUMBER = /^[1-9]\d{0,9}$/;
const SHA = /^[0-9a-f]{40}$/;
// Neither part may start with "-", so no value reaches gh or a child as an option.
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
// missing-records runs up to seven checks of ten minutes each.
const CHECK_TIMEOUT_MS = 75 * 60 * 1000;
const GH_TIMEOUT_MS = 2 * 60 * 1000;

/** The arguments, or null for an unknown, repeated or missing flag, or a value of the wrong shape. */
function parse([pr, ...rest]) {
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!["--repo", "--sha", "--coordination"].includes(rest[i]) || rest[i] in opts || i + 1 >= rest.length) return null;
    opts[rest[i]] = rest[i + 1];
  }
  const coordination = opts["--coordination"];
  if (!NUMBER.test(pr ?? "") || !REPO.test(opts["--repo"] ?? "") || !SHA.test(opts["--sha"] ?? "")) return null;
  if (coordination !== undefined && !NUMBER.test(coordination)) return null;
  return { pr, repo: opts["--repo"], sha: opts["--sha"], coordination };
}

/** Why missing-records.mjs --after-gate didn't pass, or null when it exited 0. Its list goes straight to this output. */
function afterGate({ pr, repo, sha, coordination }) {
  const args = [join(HERE, "missing-records.mjs"), pr, "--repo", repo, "--sha", sha, "--after-gate", ...(coordination ? ["--coordination", coordination] : [])];
  const r = spawnSync(process.execPath, args, { stdio: ["ignore", "inherit", "inherit"], timeout: CHECK_TIMEOUT_MS });
  if (r.error) return `couldn't finish: ${r.error.code ?? r.error.message}`;
  if (r.signal) return `was killed by ${r.signal}`;
  return r.status === 0 ? null : `exited ${r.status}`;
}

/** `gh api` by gh's full path on PATH, never one in the checkout. Its JSON answer; throws with gh's own last line. */
function gh(...args) {
  const how = commandFor("gh", ["api", ...args]);
  if (how.why) throw new Error(how.why);
  try {
    const out = execFileSync(how.file, how.args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: how.env, windowsVerbatimArguments: how.verbatim, timeout: GH_TIMEOUT_MS });
    return JSON.parse(out);
  } catch (error) {
    throw new Error(String(error.stderr || error.message).trim().split("\n").at(-1));
  }
}

/** The tree of commit `ref` (a sha or a branch name), or throws. */
function treeOf(repo, ref) {
  const tree = gh(`repos/${repo}/commits/${ref}`)?.commit?.tree?.sha;
  if (!SHA.test(tree ?? "")) throw new Error(`GitHub gave no tree for ${ref}`);
  return tree;
}

/** Runs the check, the merge and the tree check in order. Returns the exit code; prints one line per step. */
function main(opts) {
  const say = (line, code) => (process.stdout.write(`merge: ${line}\n`), code);
  const why = afterGate(opts);
  if (why) return say(`not merged: missing-records.mjs --after-gate ${why}, so no merge call was made. Fix what it lists, then run this again.`, 1);
  let merged;
  try {
    // The path goes last: gh sends the -f fields as the PUT's body.
    merged = gh("--method", "PUT", "-f", "merge_method=squash", "-f", `sha=${opts.sha}`, `repos/${opts.repo}/pulls/${opts.pr}/merge`);
  } catch (error) {
    return say(`not merged: the merge call failed: ${error.message}`, 1);
  }
  if (merged?.merged !== true || !SHA.test(merged?.sha ?? "")) {
    return say(`not merged: the merge call failed: ${merged?.message ?? "GitHub didn't say it merged"}`, 1);
  }
  say(`merged #${opts.pr} as ${merged.sha} (squash of ${opts.sha}).`);
  let trees;
  try {
    trees = { main: treeOf(opts.repo, "main"), head: treeOf(opts.repo, opts.sha) };
  } catch (error) {
    return say(`merged, but can't read the trees to check main: ${error.message}`, 1);
  }
  if (trees.main !== trees.head) {
    return say(`merged, but main's tree ${trees.main} differs from the head's tree ${trees.head}. Check main before the next merge.`, 1);
  }
  return say(`main's tree ${trees.main} equals the head's tree.`, 0);
}

const opts = parse(process.argv.slice(2));
if (!opts) {
  process.stderr.write(`merge: ${USAGE}\n`);
  process.exit(2);
}
process.exitCode = main(opts);
