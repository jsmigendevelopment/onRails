#!/usr/bin/env node
// The one merge command (#1902): a merge can't skip the after-gate records check, and it needs no GraphQL.
//   node merge.mjs <pr> --repo <owner>/<name> --sha <sha> [--coordination <n>]
// From your checkout of main, it first runs main's own `insights.mjs land --verify <pr> --repo <repo>` (#1962), whose
// answer alone picks the path: nothing in the pull request's body, title, branch or labels does.
// - The records path: land --verify exits 0 and prints exactly <sha> on one line (a records-only pull request, decision
//   332-1, verified at that head). Then main and <sha> must have exactly one merge base and <sha> no merge commit main
//   lacks (land --verify's diff reads one base; GitHub merges over all of them). Then the shared head gate requires
//   passing checks and approval at that sha, and merge-hold.mjs (with --coordination when given) must pass.
//   land --verify stands in for own-branch, evidence and has-records.
// - Exit 0 with anything else printed (nothing, another sha, more lines): no merge call, and the line says what it got.
// - Any other answer (exit 1 for a pull request that isn't records-only, exit 2, a crash, no insights.mjs here): the
//   code path, as before. It runs missing-records.mjs <pr> --repo --sha --after-gate (with --coordination when given;
//   else missing-records reads the coordination issue from the profile) and shows its list, and goes on only on exit 0.
// Either path then squash-merges over REST, pinned to <sha>: `PUT repos/<repo>/pulls/<pr>/merge`, so a push after the
// check makes the call fail. It prints the merge commit, then reads main's tree and the head's tree and says whether
// they are the same.
// The organizer's clear (#2041, decision 2041-1), opt-in: where docs/profile.toml here sets `[lanes] merge_clear =
// "exception"`, the code path also needs merge-clear.mjs's answer after the check passes: a clear at <sha>, or the
// four conditions of the exception. Unset (or "off"): no clear is read, as before. The records path never needs one.
// Checks are a periodic audit, never a merge gate (#2457). docs/profile.toml here picks the gates mode (gates-mode.mjs's
// readMode: no profile or no [gates] is `audit`, any doubt is `gate`). In `audit`, the default, no merge path reads a
// check result or main's red marker: the code path runs agent-files.mjs gate, merge-hold.mjs and head-gate.mjs
// --review-only (the head, conflicts, the review verdict and request-changes); the records path and the clear read the
// same review-only predicate. Only `[gates] mode = "gate"` runs the checks gate described above.
// Exit 0: checked, merged, and main's tree is the head's. 1: the check failed (no merge call made), the merge call
// failed, or main's tree can't be read or differs; the line names which. 2: a usage error, and nothing ran.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commandFor } from "./command-for.mjs";
import { mainHalt } from "./main-status.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE = "usage: merge.mjs <pr> --repo <owner>/<name> --sha <40-character lower-case sha> [--coordination <n>]";
const NUMBER = /^[1-9]\d{0,9}$/;
const SHA = /^[0-9a-f]{40}$/;
// Neither part may start with "-", so no value reaches gh or a child as an option.
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
// missing-records runs up to seven checks of ten minutes each.
const CHECK_TIMEOUT_MS = 75 * 60 * 1000;
// land --verify and merge-hold each make a few git and API calls.
const STEP_TIMEOUT_MS = 10 * 60 * 1000;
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

/** Why a child script next to this one didn't pass, or null when it exited 0. Its lines go straight to this output. */
function child(script, args, timeout) {
  const r = spawnSync(process.execPath, [join(HERE, script), ...args], { stdio: ["ignore", "inherit", "inherit"], timeout });
  if (r.error) return `couldn't finish: ${r.error.code ?? r.error.message}`;
  if (r.signal) return `was killed by ${r.signal}`;
  return r.status === 0 ? null : `exited ${r.status}`;
}

const coordinated = ({ coordination }) => (coordination ? ["--coordination", coordination] : []);

/** Why missing-records.mjs --after-gate didn't pass, or null when it exited 0. */
const afterGate = (opts) => child("missing-records.mjs", [opts.pr, "--repo", opts.repo, "--sha", opts.sha, "--after-gate", ...coordinated(opts)], CHECK_TIMEOUT_MS);

/** The audit-mode code path (#2457): the agent-file guard, the person's hold and the review-only head gate, in order. */
function reviewPath(opts) {
  const steps = [
    ["agent-files.mjs", ["gate", opts.pr, "--repo", opts.repo, "--head", opts.sha]],
    ["merge-hold.mjs", [opts.pr, "--repo", opts.repo, ...coordinated(opts)]],
    ["head-gate.mjs", [opts.pr, "--repo", opts.repo, "--sha", opts.sha, "--review-only"]],
  ];
  for (const [script, args] of steps) {
    const why = child(script, args, STEP_TIMEOUT_MS);
    if (why) return `${script} ${why}`;
  }
  return null;
}

/**
 * The path main's land --verify picks: { records: true } only on exit 0 with exactly one line, `<sha>`; { refuse } on
 * exit 0 with anything else; otherwise { note } for the code path. Its warnings go to stderr as it prints them.
 */
function route({ pr, repo, sha }) {
  const script = join(HERE, "insights.mjs");
  if (!existsSync(script)) return { note: "insights.mjs isn't next to this script, so land --verify didn't run" };
  const r = spawnSync(process.execPath, [script, "land", "--verify", pr, "--repo", repo],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: STEP_TIMEOUT_MS, maxBuffer: 1024 * 1024 });
  if (r.error) return { note: `land --verify couldn't finish: ${r.error.code ?? r.error.message}` };
  if (r.signal) return { note: `land --verify was killed by ${r.signal}` };
  if (r.status !== 0) return { note: `land --verify exited ${r.status}` };
  const lines = r.stdout.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length === 1 && lines[0] === sha) return { records: true };
  // Only a sha is ever echoed back: anything else it printed is described, not shown.
  if (!lines.length) return { refuse: "land --verify exited 0 but printed no head sha" };
  if (lines.length > 1) return { refuse: `land --verify exited 0 but printed ${lines.length} lines, not one head sha` };
  if (SHA.test(lines[0])) return { refuse: `land --verify verified head ${lines[0]}, not --sha ${sha}` };
  return { refuse: "land --verify exited 0 but printed something other than a head sha" };
}

/** `gh api` by gh's full path on PATH, never one in the checkout. Its text; throws with gh's own last line. */
function ghText(...args) {
  const how = commandFor("gh", ["api", ...args]);
  if (how.why) throw new Error(how.why);
  try {
    return execFileSync(how.file, how.args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: how.env, windowsVerbatimArguments: how.verbatim, timeout: GH_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    throw new Error(String(error.stderr || error.message).trim().split("\n").at(-1));
  }
}
/** `gh api`'s JSON answer. */
const gh = (...args) => JSON.parse(ghText(...args));

/**
 * Why the pull request has no gate pass at `sha` it can rely on, or null. Verified records use the shared head gate.
 * The organizer's clear exception still checks the trusted, unedited pass header and gives trusted failures priority.
 */
async function gatePass({ pr, repo, sha, recordsOnly = false, audit = false }) {
  // Loaded here, so the code path loads only what it did before #1962.
  const { repoTrust, trustedAuthor } = await import("../../ask/scripts/github-records.mjs");
  let trust;
  let list;
  try {
    trust = repoTrust(repo, ghText);
    list = gh("--paginate", "--slurp", `repos/${repo}/issues/${pr}/comments?per_page=100`).flat();
  } catch (error) {
    return `couldn't read #${pr}'s comments or ${repo}'s owner: ${error.message}`;
  }
  const trusted = (comment) => trustedAuthor(comment, trust);
  if (recordsOnly || audit) {
    const { headGate, isKitRepo } = await import("./head-gate.mjs");
    // land --verify already pinned this head (records path); the merge call is pinned to it too (audit).
    const reasons = headGate({ pr: Number(pr), sha, head: sha, comments: list, trusted, changedFiles: [], kit: isKitRepo(repo), checks: !audit });
    return reasons.length ? reasons.join("\n- ") : null;
  }
  const pass = new RegExp(`^Checks: pass @ ${sha}[ \\t]*$`);
  const fail = new RegExp(`^Checks: fail @ ${sha}`, "m");
  const found = { pass: [], edited: [], fail: [] };
  for (const c of list) {
    if (!trusted(c)) continue;
    const body = String(c.body ?? "");
    if (fail.test(body)) found.fail.push(c.id);
    else if (!pass.test(body.split(/\r?\n/)[0])) continue;
    else if (typeof c.created_at === "string" && c.updated_at === c.created_at) found.pass.push(c.id);
    else found.edited.push(c.id);
  }
  if (found.fail.length) return `trusted comment ${found.fail.join(", ")} says Checks: fail @ ${sha}`;
  if (found.pass.length) return null;
  const edited = found.edited.length ? ` (comment ${found.edited.join(", ")} has that line but was edited, and REST can't show who edited it)` : "";
  return `no trusted, unedited comment starts with Checks: pass @ ${sha}${edited}`;
}

/**
 * Why the verified head's merge could change more than land --verify read, or null. land --verify diffs main...<sha>,
 * which uses one merge base, while GitHub's merge uses all of them (#1962 threat 1, #1989). So the records path needs
 * exactly one merge base and no merge commit main lacks. land only makes single-parent commits on main. Run in the
 * checkout land --verify just fetched main and the head into, with land's own git; a git error refuses too.
 */
async function oneBase({ sha }) {
  const { checkoutAt, git } = await import("./insights-land.mjs");
  const main = "refs/remotes/origin/main";
  try {
    const root = checkoutAt(process.cwd());
    const bases = git(root, ["merge-base", "--all", main, sha]).split("\n").filter(Boolean);
    if (bases.length !== 1) return `main and ${sha} have ${bases.length} merge bases, not one`;
    const merges = git(root, ["rev-list", "--merges", `${main}..${sha}`]).split("\n").filter(Boolean);
    if (merges.length) return `${sha} brings ${merges.length} merge commit(s) main doesn't have, first ${merges[0]}`;
  } catch (error) {
    return `git couldn't read the merge bases of main and ${sha}: ${String(error.stderr || error.message).trim().split("\n").at(-1)}`;
  }
  return null;
}

/** Why the records path can't merge, or null: one merge base, the gate's pass at the sha, then merge-hold.mjs. */
async function recordsCheck(opts, audit) {
  const split = await oneBase(opts);
  if (split) return split;
  const gate = await gatePass({ ...opts, recordsOnly: true, audit });
  if (gate) return gate;
  const hold = child("merge-hold.mjs", [opts.pr, "--repo", opts.repo, ...coordinated(opts)], STEP_TIMEOUT_MS);
  return hold ? `merge-hold.mjs ${hold}` : null;
}

/** docs/profile.toml here, or "" when there's none. Throws when it can't be read. */
function profileText() {
  try {
    return readFileSync(join(process.cwd(), "docs", "profile.toml"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw new Error(`can't read docs/profile.toml (${error.code ?? error.message})`);
  }
}

/** True when the profile leaves checks to the audit (#2457): no profile, or [gates] mode = "audit" plainly. */
async function auditHere(profile) {
  if (!profile) return true;
  const { readMode } = await import("./gates-mode.mjs");
  return readMode(profile).mode === "audit";
}

/** The clear mode from the TOML profile, or "off" when there is no profile. */
async function clearModeHere(profile) {
  if (!profile) return "off";
  const { clearMode } = await import("./merge-clear.mjs");
  return clearMode(profile);
}

/** Why the pull request can't merge without the organizer's clear, or null; prints the clear or the channel line. */
async function clearCheck(opts, profile, say, audit) {
  const { clearLine, decideClear, lanesValue, unclearedLine } = await import("./merge-clear.mjs");
  const { repoTrust, trustedAuthor } = await import("../../ask/scripts/github-records.mjs");
  let answer;
  try {
    const trust = repoTrust(opts.repo, ghText);
    const coordination = opts.coordination ?? lanesValue(profile, "coordination_issue");
    answer = await decideClear({ ...opts, coordination }, {
      gh: (path) => gh(path),
      pages: (path) => gh("--paginate", "--slurp", path).flat(),
      trusted: (c) => trustedAuthor(c, trust),
      gatePass: () => gatePass({ ...opts, audit }),
    });
  } catch (error) {
    answer = { problems: [`couldn't read what the clear needs: ${error.message}`] };
  }
  if (answer.clear) {
    say(`cleared: comment ${answer.clear} says ${clearLine(opts.pr, opts.sha)}.`);
    return null;
  }
  if (answer.exception) {
    say(`no clear needed: gate, review, labels, lane and paths pass at ${opts.sha}. After the merge, post on the channel: ${unclearedLine(opts.pr, opts.sha)}`);
    return null;
  }
  return `it needs the organizer's clear at this head (${answer.problems.join("; ")}). A clear is a trusted, unedited comment whose first line is exactly: ${clearLine(opts.pr, opts.sha)}`;
}

/** The tree of commit `ref` (a sha or a branch name), or throws. */
function treeOf(repo, ref) {
  const tree = gh(`repos/${repo}/commits/${ref}`)?.commit?.tree?.sha;
  if (!SHA.test(tree ?? "")) throw new Error(`GitHub gave no tree for ${ref}`);
  return tree;
}

/** Runs the check, the merge and the tree check in order. Returns the exit code; prints one line per step. */
async function main(opts) {
  const say = (line, code) => (process.stdout.write(`merge: ${line}\n`), code);
  let profile;
  let mode;
  let audit;
  try {
    profile = profileText();
    audit = await auditHere(profile);
    mode = await clearModeHere(profile);
  } catch (error) {
    return say(`not merged: ${error.message}, so no merge call was made.`, 1);
  }
  // A red main is the audit's to report with a fix issue, so it halts merges only in the gate mode.
  const halt = audit ? null : mainHalt(opts);
  if (halt) return say(`not merged: ${halt}.`, 1);
  const way = route(opts);
  if (way.refuse) return say(`not merged: ${way.refuse}, so no merge call was made.`, 1);
  if (way.records) {
    say(`records path: land --verify verified #${opts.pr} at ${opts.sha}, so it stands in for own-branch, evidence and has-records.`);
    const why = await recordsCheck(opts, audit);
    if (why) return say(`not merged: records path: ${why}, so no merge call was made.`, 1);
  } else if (audit) {
    say(`code path: ${way.note}. Checks are a periodic audit (gates mode audit), so the merge reads the review, not a check.`);
    const why = reviewPath(opts);
    if (why) return say(`not merged: ${why}, so no merge call was made.`, 1);
    const clear = mode === "exception" ? await clearCheck(opts, profile, say, audit) : null;
    if (clear) return say(`not merged: ${clear}, so no merge call was made.`, 1);
  } else {
    say(`code path: ${way.note}, so the code-PR checks run.`);
    const why = afterGate(opts);
    if (why) return say(`not merged: missing-records.mjs --after-gate ${why}, so no merge call was made. Fix what it lists, then run this again.`, 1);
    const clear = mode === "exception" ? await clearCheck(opts, profile, say, audit) : null;
    if (clear) return say(`not merged: ${clear}, so no merge call was made.`, 1);
  }
  // Main can go red while the checks are running. Both merge paths pass here.
  const latest = audit ? null : mainHalt(opts);
  if (latest) return say(`not merged: ${latest}.`, 1);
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
process.exitCode = await main(opts);
