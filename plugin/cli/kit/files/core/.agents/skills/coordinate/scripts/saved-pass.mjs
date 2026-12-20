#!/usr/bin/env node
// `coordinate` step 8, "Check main" (#1725): has the gate already passed this commit's tree? Run it from your checkout
// of main:
//   node saved-pass.mjs <sha>
// It reads the `check` records in docs/insights/ of the checkout it sits in, as mark-check.mjs writes them there, and
// only a file `land` would land as it is (heldRecords). Git computes the tree of <sha> and of each record's commit; no
// tree is read from a record's text. Its git calls are isolated: no hooks, no fsmonitor, no global or system config,
// no replace objects, no lazy fetch. It writes nothing, calls no API, and never checks out or runs anything.
// Exit 0: the newest `check` record whose commit has this tree has state success; it prints the `Checks: pass` line.
// Exit 3 (#1728): no record has this tree, but the newest record for a commit C's tree passed, and `git diff-tree` from C
// to <sha> lists only record changes: an added or modified regular file at docs/insights/<day>/<record>.json or
// docs/evidence/<issue>/<sha>.jsonl. It prints `Records only since <C>` and the record tests to run with pr-rules.mjs.
// Exit 1: no saved pass, and why. Exit 2: a usage or git error. A caller treats exit 1 and 2 as "run the checks".
// Only a full run is a saved pass (#2262): a record that decides for exit 0 or 3 has scope `full`, or no scope field (a
// record from before scopes, each from a full gate run). Scope `build` (build and typecheck only) or any other value is
// exit 1. Nor is a success with no command that passed, or with one that failed (#3141): exit 1, run the checks.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { heldRecords } from "./insights-carry.mjs";
import { unprovedSuccess } from "./insights-record.mjs";

const USAGE = "Usage: saved-pass.mjs <sha> (a full 40-character lower-case commit sha)";
/**
 * The tests that read the kit's own docs/insights/ records (#1728): a records-only head runs these and pr-rules.mjs.
 * saved-pass-records.test.mjs fails when a test that reads them is missing here.
 */
export const RECORD_TESTS = ["check-review-compat", "insights-command-names", "insights-gate-files", "insights-line-required",
  "insights-printed-separators", "insights-run-cost", "insights-size-record", "insights-strict", "insights-usage-window"]
  .map((name) => `cli/test/${name}.test.mjs`);
const SHA = /^[0-9a-f]{40}$/;
// A record change's whole path, as evidence.mjs names the two kinds (#1638, #1349); no `..`, backslash or control
// character fits either. Anything else in the diff, or any other mode or status, means the full gate.
const RECORD_PATHS = [
  /^docs\/insights\/\d{4}-\d{2}-\d{2}\/\d{4}-[a-z]+(?:-[a-z]+)*-\d+-[0-9a-f]{6}\.json$/,
  /^docs\/evidence\/\d+\/[0-9a-f]{40}\.jsonl$/,
];
// `git diff-tree --raw` for an added (A, from no file) or modified (M, regular to regular) file: the only two kinds.
const RECORD_CHANGE = /^:(?:000000 100644 0{40,64} [0-9a-f]{40,64} A|100644 100644 [0-9a-f]{40,64} [0-9a-f]{40,64} M)$/;
// The checkout this script sits in (<root>/.agents/skills/coordinate/scripts/), found without git, as mark-check.mjs
// finds it: no variable or folder it is started from can move it.
const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));

// As insights-carry.mjs's and pr-size-trust.mjs's git: no token, no GIT_ variable that moves the repository or adds
// config, and nothing the checkout's own config names can start a program.
const UNSAFE_ENV = /TOKEN|SECRET|PASSWORD|API_KEY|^GIT_|^GH_|^GITHUB_/i;
const SAFE_GIT = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.attributesFile=/dev/null"];
const isolated = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !UNSAFE_ENV.test(name))),
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1", HOME: "/dev/null", XDG_CONFIG_HOME: "/dev/null",
  // A replace ref could give a commit another tree; a lazy fetch would reach the network. Git looks for no repo above ROOT.
  GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_CEILING_DIRECTORIES: dirname(realpathSync(ROOT)),
});

/**
 * Each sha's tree, by one isolated `git cat-file --batch-check`, as a Map of sha to tree: only a sha that is a commit in
 * this checkout gets one. The shas are 40 hex characters, checked by the caller, and go on stdin, never on the command line.
 */
function treesOf(shas) {
  const input = shas.flatMap((sha) => [sha, `${sha}^{tree}`]).join("\n");
  const r = spawnSync("git", [...SAFE_GIT, "cat-file", "--batch-check=%(objectname) %(objecttype)"], {
    cwd: ROOT, env: isolated(), input: `${input}\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git cat-file: ${r.stderr.trim() || `exit ${r.status}`}`);
  const lines = r.stdout.split("\n");
  const trees = new Map();
  shas.forEach((sha, i) => {
    const [commit, tree] = [lines[2 * i], lines[2 * i + 1]];
    const treeId = /^([0-9a-f]{40}) tree$/.exec(tree ?? "")?.[1];
    if (commit === `${sha} commit` && treeId) trees.set(sha, treeId);
  });
  return trees;
}

/** The records for tree, newest first, and those written at the newest moment: all of them decide. */
function newestFor(tree, records, trees) {
  const same = records.filter((r) => trees.get(r.sha) === tree).sort((a, b) => b.at.localeCompare(a.at));
  return { same, newest: same.filter((r) => r.at === same[0]?.at) };
}

/**
 * True when the diff from commit `from` to commit `to` holds at least one change and only record changes. One isolated
 * `git diff-tree`: raw, so no diff driver or textconv runs, with no rename or copy pairing, and NUL-separated paths.
 */
function onlyRecords(from, to) {
  const r = spawnSync("git", [...SAFE_GIT, "diff-tree", "-r", "-z", "--raw", "--no-abbrev", "--no-renames", from, to], {
    cwd: ROOT, env: isolated(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git diff-tree: ${r.stderr.trim() || `exit ${r.status}`}`);
  const parts = r.stdout.split("\0");
  if (parts.pop() !== "" || !parts.length || parts.length % 2) return false;
  for (let i = 0; i < parts.length; i += 2) {
    if (!RECORD_CHANGE.test(parts[i]) || !RECORD_PATHS.some((path) => path.test(parts[i + 1]))) return false;
  }
  return true;
}

/** True when a record is a success that a command proves: at least one pass and no fail (#3141). */
const proved = (record) => record.state === "success" && !unprovedSuccess(record);

/** True when a record proves a full run: scope `full`, or none, as every record from before scopes. */
const isFull = (record) => record.scope === undefined || record.scope === "full";

/** Why a record that isn't a full run counts for no saved pass. */
const notFull = (record) => (record.scope === "build"
  ? "covered build and typecheck only (scope: build), not the full checks"
  : `has scope: ${JSON.stringify(record.scope)}, which isn't a full run`);

/**
 * The commit whose tree passed a full run, newest pass first, from which sha differs only by records: { since }. Else
 * { since: null, partial }, where partial is the newest such pass that wasn't a full run, if any, to say why.
 */
function recordsOnlySince(sha, records, trees) {
  const passed = [...new Set(records.filter((r) => trees.has(r.sha)).map((r) => trees.get(r.sha)))]
    .map((tree) => newestFor(tree, records, trees).newest)
    .filter((newest) => newest.every(proved))
    .sort((a, b) => b[0].at.localeCompare(a[0].at));
  let partial = null;
  for (const newest of passed) {
    if (!onlyRecords(newest[0].sha, sha)) continue;
    if (newest.every(isFull)) return { since: newest[0].sha, partial };
    partial ??= newest.find((r) => !isFull(r));
  }
  return { since: null, partial };
}

/** The answer for sha among `records` (this checkout's check records): { status, text }. */
function answer(sha, records, trees) {
  const tree = trees.get(sha);
  const { same, newest } = newestFor(tree, records, trees);
  if (!same.length) {
    const { since, partial } = recordsOnlySince(sha, records, trees);
    if (since) return { status: 3, text: [`Records only since ${since}: run pr-rules.mjs and the record tests`, ...RECORD_TESTS].join("\n") };
    if (partial) {
      return { status: 1, text: `No saved pass for ${sha}: it differs from ${partial.sha} only by records, but that commit's newest check record (${partial.at}) ${notFull(partial)}. Run the checks.` };
    }
    const unproved = records.filter((r) => r.state === "success" && !trees.has(r.sha));
    const fetch = unproved.map((r) => `A success record names ${r.sha}, which isn't a commit in this checkout, so it doesn't count: run git fetch origin ${r.pr ? `pull/${r.pr}/head` : r.sha}, then run this again.`);
    return { status: 1, text: [`No saved pass for ${sha}: no check record's commit here has its tree ${tree}. Run the checks.`, ...fetch].join("\n") };
  }
  // Records written at the same moment all decide: one that isn't a success is enough to refuse.
  const bad = newest.find((r) => r.state !== "success");
  if (bad) {
    return { status: 1, text: `No saved pass for ${sha}: the newest check record for its tree (${bad.sha}, ${bad.at}) has state: ${bad.state ?? "none"}. Run the checks.` };
  }
  // A success whose commands prove no pass (all skipped, none, or one red) is no saved pass either (#3141).
  const unproved = newest.find((r) => !proved(r));
  if (unproved) {
    return { status: 1, text: `No saved pass for ${sha}: the newest check record for its tree (${unproved.sha}, ${unproved.at}) says success, but ${unprovedSuccess(unproved)}. Run the checks.` };
  }
  // The same for a record that isn't a full run: a build-only pass never stands in for the full checks.
  const partial = newest.find((r) => !isFull(r));
  if (partial) return { status: 1, text: `No saved pass for ${sha}: the newest check record for its tree (${partial.sha}, ${partial.at}) ${notFull(partial)}. Run the checks.` };
  const checked = newest.find((r) => r.sha === sha) ?? newest[0];
  return { status: 0, text: checked.sha === sha ? `Checks: pass @ ${sha} (saved pass)` : `Checks: pass @ ${sha} (same tree as ${checked.sha}, saved pass)` };
}

export function main(argv) {
  const [sha] = argv;
  if (argv.length !== 1 || !SHA.test(sha ?? "")) {
    console.error(USAGE);
    return 2;
  }
  try {
    const records = heldRecords(ROOT).filter((r) => r.kind === "check" && typeof r.sha === "string" && SHA.test(r.sha));
    const trees = treesOf([...new Set([sha, ...records.map((r) => r.sha)])]);
    if (!trees.has(sha)) {
      console.error(`${sha} isn't a commit in this checkout: run git fetch origin main, then run this again.`);
      return 2;
    }
    const { status, text } = answer(sha, records, trees);
    console.log(text);
    return status;
  } catch (error) {
    console.error(`saved-pass: ${String(error.message).split("\n")[0]}. No saved pass: run the checks.`);
    return 2;
  }
}

/** True when node started this file, also through a symlinked file or folder (#439, #506): argv[1] by its real path. */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
