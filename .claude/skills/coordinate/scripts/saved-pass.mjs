#!/usr/bin/env node
// `coordinate` step 8, "Check main" (#1725): has the gate already passed this commit's tree? Run it from your checkout
// of main:
//   node saved-pass.mjs <sha>
// It reads the `check` records in docs/insights/ of the checkout it sits in, as mark-check.mjs writes them there, and
// only a file `land` would land as it is (heldRecords). Git computes the tree of <sha> and of each record's commit; no
// tree is read from a record's text. Its git calls are isolated: no hooks, no fsmonitor, no global or system config,
// no replace objects, no lazy fetch. It writes nothing, calls no API, and never checks out or runs anything.
// Exit 0: the newest `check` record whose commit has this tree has state success; it prints the `Checks: pass` line.
// Exit 1: no saved pass, and why. Exit 2: a usage or git error. A caller treats every exit but 0 as "run the checks".
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { heldRecords } from "./insights-carry.mjs";

const USAGE = "Usage: saved-pass.mjs <sha> (a full 40-character lower-case commit sha)";
const SHA = /^[0-9a-f]{40}$/;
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

/** The answer for sha among `records` (this checkout's check records): { status, text }. */
function answer(sha, records, trees) {
  const tree = trees.get(sha);
  const same = records.filter((r) => trees.get(r.sha) === tree).sort((a, b) => b.at.localeCompare(a.at));
  if (!same.length) {
    const unproved = records.filter((r) => r.state === "success" && !trees.has(r.sha));
    const fetch = unproved.map((r) => `A success record names ${r.sha}, which isn't a commit in this checkout, so it doesn't count: run git fetch origin ${r.pr ? `pull/${r.pr}/head` : r.sha}, then run this again.`);
    return { status: 1, text: [`No saved pass for ${sha}: no check record's commit here has its tree ${tree}. Run the checks.`, ...fetch].join("\n") };
  }
  // Records written at the same moment all decide: one that isn't a success is enough to refuse.
  const newest = same.filter((r) => r.at === same[0].at);
  const bad = newest.find((r) => r.state !== "success");
  if (bad) {
    return { status: 1, text: `No saved pass for ${sha}: the newest check record for its tree (${bad.sha}, ${bad.at}) has state: ${bad.state ?? "none"}. Run the checks.` };
  }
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
