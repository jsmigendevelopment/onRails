#!/usr/bin/env node
// The kit's git hooks (#1796). The session-start hook runs `install`, which writes a small commit-msg and pre-push
// script into this clone's hooks folder. Each runs this file from the checkout, so the rules come with the kit.
//   node git-hooks.mjs install                  write the two hooks; an existing hook that isn't the kit's is kept
//   node git-hooks.mjs commit-msg <file>        git runs it with the message file
//   node git-hooks.mjs pre-push <remote> <url>  git runs it with the refs on stdin
// commit-msg: no AI credit line (a co-author at an AI vendor's or agent bot's address, a tool's own footer), ever. It
// asks for no model or effort lines: those live in the insights records (#1879).
// pre-push, for each branch pushed: a feat/<n>-name or fix/<n>-name branch (pr-rules.mjs's rule, so it names its
// issue) or a chore/<n>-name one (the kit's update flow), under pr-size.mjs's limit against <remote>/main. The kit's
// data branches pass, and so does creating main. ONRAILS_NO_ISSUE="<reason>" lets a branch for a `no-issue` pull request
// through, and ONRAILS_SIZE_EXCEPTION="<reason>" an oversized one; the pull request still needs the label (and the
// size line). A push that adds only docs/insights/ records to a branch the remote has isn't counted again.
// Bundle drift (#3345): in the onRails repo itself (cli/scripts/bundle.mjs here), a push of an issue
// or chore branch at HEAD also runs `bundle.mjs --check` on the work tree, and a plugin/cli that doesn't match the kit
// source stops the push, so no pull request reaches aimain without `npm --prefix cli run bundle`. A dirty work tree
// can't speak for HEAD: the check is skipped there, with a notice. Elsewhere (a project the kit is installed in) no
// bundle script exists and nothing runs.
// The hook git runs (shim below) skips, with a notice, where node isn't on PATH or where the hook scripts in the work
// tree differ from HEAD: a merge, pull, cherry-pick or am puts the incoming code there before anyone has run it.
// Exit 0 lets git go on; 1 stops it, with why on stderr.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BRANCH } from "./pr-rules.mjs";
import { main as countSize } from "./pr-size.mjs";

const MARK = "onRails git hook (#1796)";
const HOOKS = ["commit-msg", "pre-push"];
// Only real AI-credit lines: a co-author at an AI vendor's address or an agent bot's GitHub address, and the tools' own
// footers. A person named Devin, Claude or Gemini, an .ai address, or prose about AI is a person's own words: never refused.
const AI_BOTS = String.raw`Copilot|copilot-swe-agent\[bot\]|devin-ai-integration\[bot\]|claude\[bot\]|chatgpt-codex-connector\[bot\]|google-labs-jules\[bot\]|cursor\[bot\]`;
const AI_ADDRESS = String.raw`<[^>]*@(?:[\w-]+\.)*(?:anthropic|openai|cursor)\.com>|<(?:\d+\+)?(?:${AI_BOTS})@users\.noreply\.github\.com>`;
const AI_CREDIT = [
  new RegExp(String.raw`^\s*co-authored-by:.*(?:${AI_ADDRESS})`, "i"),
  /generated with \[claude code\]/i,
  /^\s*(?:claude|codex)-session:/i,
];
const SCISSORS = /^# -+ >8 -+$/m;
// Branches the kit pushes that never close an issue: screenshots, research, the loop's data and the records branch.
const DATA_BRANCHES = /^(?:screenshots\/|research\/|chore\/insights-|dependabot\/)|^(?:claims|loop-status)$/;
// The kit's update flow names its issue on a chore branch (update/SKILL.md step 1).
const CHORE_BRANCH = /^chore\/\d+-[a-z0-9][a-z0-9-]*$/;
const RECORDS = /^docs\/insights\//;
// What git-hooks.mjs loads: the shim runs it only when these match HEAD.
const SCRIPT_DIRS = ".agents/skills/coordinate/scripts .agents/skills/ask/scripts";
const ZERO = /^0+$/;

/** The message as git keeps it: no comment lines, nothing after the scissors line. */
function cleaned(message) {
  const cut = SCISSORS.exec(message);
  return (cut ? message.slice(0, cut.index) : message).split("\n").filter((line) => !line.startsWith("#")).join("\n").trim();
}

/** Every reason the commit message is refused. Empty when it passes. */
export function commitProblems(message) {
  const text = cleaned(message);
  return text.split("\n").filter((line) => AI_CREDIT.some((re) => re.test(line)))
    .map((line) => `Remove the AI credit line "${line.trim()}": commits carry no AI credit.`);
}

/** Every reason the push is refused. `count(base, sha)` is pr-size.mjs's exit code for the commit against base;
 * `recordsOnly(from, to)` is true when the commits between change only docs/insights/. */
export function pushProblems(remote, input, { env = {}, base = null, count, recordsOnly = () => false }) {
  const problems = [];
  for (const line of input.split("\n").filter((l) => l.trim())) {
    const [, local, ref, remoteSha] = line.trim().split(/\s+/);
    if (ZERO.test(local ?? "0") || !ref?.startsWith("refs/heads/")) continue;
    const branch = ref.slice("refs/heads/".length);
    if (branch === "main") {
      if (!ZERO.test(remoteSha ?? "")) problems.push("Never push straight to main: push a feat/<issue>- or fix/<issue>- branch and open a pull request.");
    } else if (!DATA_BRANCHES.test(branch)) {
      const issue = BRANCH.test(branch) || CHORE_BRANCH.test(branch);
      if (!issue && !/\p{L}/u.test(env.ONRAILS_NO_ISSUE ?? "")) {
        problems.push(`The branch "${branch}" must look like feat/<issue>-short-name or fix/<issue>-short-name (chore/<issue>-short-name for the kit's update): every change has an issue. A pull request with the no-issue label pushes with ONRAILS_NO_ISSUE="<reason>".`);
        continue;
      }
      if (!issue) process.stderr.write(`No issue: ${env.ONRAILS_NO_ISSUE}. The pull request still needs the no-issue label.\n`);
      if (!ZERO.test(remoteSha ?? "0") && recordsOnly(remoteSha, local)) continue;
      problems.push(...sizeProblems(remote, local, { env, base, count }));
    }
  }
  return problems;
}

/** The bundle-drift problem for a push, or none. `head` is HEAD's sha, `clean` whether the work tree matches HEAD, and
 * `check()` runs bundle.mjs --check: { status, output }. Only a branch push of HEAD that pushProblems also checks is checked. */
export function bundleProblems(input, { head, clean, check }) {
  const atHead = input.split("\n").filter((l) => l.trim()).some((line) => {
    const [, local, ref] = line.trim().split(/\s+/);
    if (local !== head || !ref?.startsWith("refs/heads/")) return false;
    const branch = ref.slice("refs/heads/".length);
    return branch !== "main" && !DATA_BRANCHES.test(branch);
  });
  if (!atHead) return [];
  if (!clean) {
    process.stderr.write("Bundle check skipped: the work tree has uncommitted changes, so it can't speak for HEAD. The merge gate's bundle:check still runs.\n");
    return [];
  }
  const { status, output } = check();
  if (status === 0) return [];
  return [`${output.trim()}\nThe plugin bundle doesn't match the kit source. Run npm --prefix cli run bundle, commit plugin/cli, then push again.`];
}

const BUNDLE = "cli/scripts/bundle.mjs";

/** bundleProblems for this clone; none where there's no bundle script (any repo but onRails). */
function cloneBundleProblems(input, root) {
  if (!existsSync(join(root, BUNDLE))) return [];
  const head = git(["rev-parse", "HEAD"], root).stdout.trim();
  const status = git(["status", "--porcelain", "--untracked-files=no"], root);
  const clean = status.status === 0 && status.stdout.trim() === "";
  const check = () => {
    const r = spawnSync(process.execPath, [join(root, BUNDLE), "--check"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { status: r.status ?? 1, output: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? r.error.message : ""}` };
  };
  return bundleProblems(input, { head, clean, check });
}

function sizeProblems(remote, sha, { env, base, count }) {
  if (!base) return [`The size can't be counted: there's no ${remote}/main here. Run git fetch ${remote} main, then push again.`];
  const code = count(base, sha);
  if (code === 0) return [];
  const reason = env.ONRAILS_SIZE_EXCEPTION ?? "";
  if (code === 1 && /\p{L}/u.test(reason)) {
    process.stderr.write(`Size exception: ${reason}. The pull request still needs the size-exception label and a "Size exception: <reason>" line.\n`);
    return [];
  }
  if (code === 1) return ["Over the size limit (the count is above). Split the change into pull requests of under 1,000 changed lines."];
  return [`The size couldn't be counted (the reason is above). Run git fetch ${remote} main, then push again.`];
}

const git = (args, cwd) => spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The shell script git runs: it starts this file from the checkout, and does nothing where the kit isn't. */
const shim = (name) => `#!/bin/sh
# ${MARK}: the session-start hook wrote it. Delete this file to turn it off.
script="$(git rev-parse --show-toplevel)/.agents/skills/coordinate/scripts/git-hooks.mjs"
[ -f "$script" ] || exit 0
# No node on git's PATH (a GUI client, say): skip; the merge gate checks again.
command -v node >/dev/null 2>&1 || exit 0
# Run only the scripts HEAD holds: a merge, pull, cherry-pick or am puts incoming code in the work tree first.
if ! git diff --quiet HEAD -- ${SCRIPT_DIRS} 2>/dev/null; then
  echo "onRails git hooks skipped: the hook scripts differ from HEAD, so they aren't run." >&2
  exit 0
fi
exec node "$script" ${name} "$@"
`;

/** Writes the hooks into the clone's hooks folder. Returns a line for each thing it did or couldn't do. */
export function install(root) {
  const custom = git(["config", "--get", "core.hooksPath"], root).stdout.trim();
  if (custom) return [`Git hooks: not installed, because core.hooksPath is set (${custom}). Have your hook manager run \`node .agents/skills/coordinate/scripts/git-hooks.mjs commit-msg "$1"\` and \`... pre-push "$@"\`.`];
  const where = git(["rev-parse", "--git-path", "hooks"], root);
  if (where.status !== 0) return [];
  const dir = resolve(root, where.stdout.trim());
  const lines = [];
  for (const name of HOOKS) {
    const file = join(dir, name);
    const current = existsSync(file) ? readFileSync(file, "utf8") : null;
    if (current === shim(name)) continue;
    if (current !== null && !current.includes(MARK)) {
      lines.push(`Git hooks: kept your own ${name} hook. To add the kit's checks, have it run \`node .agents/skills/coordinate/scripts/git-hooks.mjs ${name}\` with the same arguments.`);
      continue;
    }
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, shim(name));
      chmodSync(file, 0o755);
      lines.push(`Git hooks: installed ${name}.`);
    } catch (error) {
      lines.push(`Git hooks: couldn't write ${name} (${error.code ?? error.message}).`);
    }
  }
  return lines;
}

/** The remote's main as a ref in this clone, or null when it has none. */
function remoteMain(remote, root) {
  const name = /^[\w.-]+$/.test(remote ?? "") ? remote : "origin";
  const ref = `refs/remotes/${name}/main`;
  return git(["rev-parse", "--verify", "-q", ref], root).status === 0 ? ref : null;
}

/** Only the variables the hooks read: a push's no-issue and size exceptions. */
const hookEnv = () => ({
  ONRAILS_NO_ISSUE: process.env.ONRAILS_NO_ISSUE,
  ONRAILS_SIZE_EXCEPTION: process.env.ONRAILS_SIZE_EXCEPTION,
});

/** True when the commits from..to change only docs/insights/ records. False when git can't tell. */
function recordsOnly(from, to, root) {
  const r = git(["diff", "--name-only", from, to], root);
  const paths = r.status === 0 ? r.stdout.split("\n").filter(Boolean) : [];
  return paths.length > 0 && paths.every((path) => RECORDS.test(path));
}

function report(problems) {
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  return problems.length ? 1 : 0;
}

export function main([command, ...args]) {
  const root = process.cwd();
  if (command === "install") {
    for (const line of install(root)) process.stdout.write(`${line}\n`);
    return 0;
  }
  if (command === "commit-msg" && args[0]) return report(commitProblems(readFileSync(args[0], "utf8")));
  if (command === "pre-push") {
    const remote = args[0] ?? "origin";
    const count = (base, sha) => countSize(["--base", base, "--head", sha]);
    const records = (from, to) => recordsOnly(from, to, root);
    const input = readFileSync(0, "utf8");
    const problems = pushProblems(remote, input, { env: hookEnv(), base: remoteMain(remote, root), count, recordsOnly: records });
    return report(problems.length ? problems : cloneBundleProblems(input, root));
  }
  process.stderr.write("Usage: git-hooks.mjs install | commit-msg <file> | pre-push <remote> <url>\n");
  return 2;
}

/** True when node started this file, also through a symlink. */
function isMainModule() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
