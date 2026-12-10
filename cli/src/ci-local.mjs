// ci local [dir] [--dry-run | --remove-workflows] [--yes]: move a repo off GitHub Actions with explicit opt-in.
// It turns Actions off (PUT /repos/{owner}/{repo}/actions/permissions, enabled=false), then opens an issue and a pull
// request on fix/<n>-no-actions that removes .github/workflows/ and writes ci = "local" to docs/stack.md.
// Actions goes off before opening the issue: while it's on, the issue and the pull request could start a workflow (issues,
// pull_request_target). The commit is made in a temp worktree from the default branch, so your checkout isn't touched.
// On Full automation it asks nothing; on other levels it asks once. --dry-run only reads.
// #200: it never deletes or writes through a symlink committed on the default branch, stops before its next step (#203: with no
// failure line for the step it skipped) and removes its worktree on SIGINT or SIGTERM, and deletes the local branch once it is pushed.
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { automationLevel } from "./full-kit.mjs";
import { writeFile } from "./files.mjs";
import { CI_FIX, githubRepo } from "./preflight-ci.mjs";
import { confirm } from "./prompt.mjs";
import { realSystem } from "./system.mjs";

const MIB = 1024 * 1024;
// A listing can be as large as the repo's tree: no fixed 1 MiB cap, and a clear error past this one.
const MAX_OUTPUT = 512 * MIB;
// The default run only reads what this clone already has. A partial clone's missing objects are never fetched: the lazy
// fetch is off (git 2.44 and later), and no transport may start, so an older git can't reach the promisor remote either.
const LOCAL_ONLY = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none", GIT_TERMINAL_PROMPT: "0" };

/**
 * git or gh with no shell: { ok, out, err, signal }, trimmed. signal names what stopped it, as after a Ctrl-C.
 * By the full path toolPath finds, never a copy in the folder it runs in or the current folder: Windows looks a bare
 * name up there first (#237, as #185 and #215 did for doctor and init --start). launch sends a .cmd through cmd.exe.
 */
export function realRun(cmd, args, { cwd, env, binary = false } = {}) {
  const r = realSystem({ projectDir: cwd ?? process.cwd() })
    .runTool(cmd, args, { cwd, env: env && { ...process.env, ...env }, encoding: binary ? "latin1" : "utf8", maxBuffer: MAX_OUTPUT, stdio: ["ignore", "pipe", "pipe"] });
  if (r.error) return { ok: false, out: "", err: r.error.code === "ENOBUFS" ? `${cmd} printed more than ${MAX_OUTPUT / MIB} MiB, which is more than ci local reads` : r.error.message };
  const stdout = r.stdout ?? "", stderr = r.stderr ?? "";
  // binary: one character per byte and untrimmed, so a file name keeps every byte it has (a path is any bytes but NUL).
  if (binary) return { ok: r.status === 0, out: stdout, err: Buffer.from(stderr, "latin1").toString("utf8").trim(), signal: r.signal ?? undefined };
  return { ok: r.status === 0, out: stdout.trim(), err: stderr.trim(), signal: r.signal ?? undefined };
}

const CI_LINE = /^ci[ \t]*=.*$/m;
/** docs/stack.md's text with ci = "local": the ci line replaced in place, or a section added at the end. */
export function withCiLocal(text = "") {
  if (CI_LINE.test(text)) return text.replace(CI_LINE, 'ci = "local"');
  const base = text && !text.endsWith("\n") ? `${text}\n` : text;
  return `${base}${base ? "\n" : "# Stack\n\n"}## Checks and deploys\n\nci = "local"\n`;
}

const firstLine = (r) => (r.signal ? `stopped by ${r.signal}` : (r.err || r.out || "no output").split("\n")[0]);
const json = (r) => {
  try { return JSON.parse(r.out); } catch { return {}; } // not JSON: the caller reports the missing field
};
const SAFE_REF = /^(?!-)[\w./-]+$/;
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const REMOVE_WORKFLOWS = "--remove-workflows";
const REMOVE_COMMAND = `${CI_FIX} ${REMOVE_WORKFLOWS}`;

/** The message of the commit that removes the workflows, with the trailers the kit's commit-msg hook asks of an agent (#1796). */
export const removeWorkflowsMessage = (issue) =>
  `#${issue} Move off GitHub Actions: remove .github/workflows/, ci = "local"\n\nAgent-Model: unknown\nAgent-Effort: unknown`;

function workflowTreeArgs(ref) {
  return ["ls-tree", "-r", "-z", ref, "--", ".github/workflows"];
}

// output is the listing with one character per byte (realRun's binary), so a name that isn't UTF-8 keeps its bytes.
function treePaths(output) {
  // Without -t, Git lists the entries a recursive removal affects, including files below a subfolder.
  return output.split("\0").filter((entry) => entry && !entry.startsWith("040000 tree "))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1)).sort();
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const decodeChar = (bytes) => {
  try { return UTF8.decode(bytes); } catch { return null; } // null: these bytes aren't one UTF-8 character
};

/**
 * A path as one JSON-style quoted string, so no two names print alike: a tab is \t, a backslash is \\, a quote is \",
 * any other control or invisible character is \u{hex}, and a byte that isn't UTF-8 is \xNN. A backslash in a name is
 * always doubled, so a name holding the characters \u{9} or \xff differs from one holding the tab or the byte.
 */
export function quotePath(path) {
  const bytes = Buffer.from(path, "latin1");
  let out = "";
  for (let at = 0; at < bytes.length;) {
    const lead = bytes[at];
    const size = lead < 0x80 ? 1 : lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc2 ? 2 : 0;
    const char = size ? decodeChar(bytes.subarray(at, at + size)) : null;
    if (char === null) {
      out += `\\x${lead.toString(16).padStart(2, "0")}`;
      at += 1;
    } else {
      out += JSON.stringify(char).slice(1, -1).replace(/[\p{C}\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);
      at += size;
    }
  }
  return `"${out}"`;
}

function printPaths(files, log) {
  for (const file of files) log(`       removes ${quotePath(file)}`);
}

// local: nothing is fetched from a promisor remote, so a missing object is an error, not a download.
function listWorkflows(root, ref, run, local) {
  const tree = run("git", workflowTreeArgs(ref), { cwd: root, binary: true, ...(local ? { env: LOCAL_ONLY } : {}) });
  return tree.ok ? { files: treePaths(tree.out) } : { error: firstLine(tree) };
}

// The pull request removes the default branch's workflow files, so the plan lists those, not the checkout's (#200).
// It reads git's own copy (origin/HEAD, as last fetched): a dry run stays offline and calls no API.
function defaultBranchFiles(root, run) {
  const head = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { cwd: root });
  if (!head.ok || !SAFE_REF.test(head.out)) return null;
  return { ref: head.out, ...listWorkflows(root, head.out, run, true) };
}

function plan(repo, listed, log, dryRun) {
  log(`onrails ci local: move ${repo} off GitHub Actions${dryRun ? " (dry run, nothing changed)" : ""}`);
  log(`  1. Turn Actions off: PUT /repos/${repo}/actions/permissions enabled=false`);
  log(`  2. Open an issue, then a pull request on fix/<n>-no-actions from the default branch${listed ? ` (${listed.ref}, as last fetched)` : ""} that:`);
  if (!listed) log("       removes .github/workflows/ (git can't name the default branch to list it: git remote set-head origin --auto)");
  else if (listed.error) log(`       couldn't list ${listed.ref}'s workflow files from the objects this clone has (this listing fetches nothing): ${listed.error}`);
  else if (!listed.files.length) log("       no workflow files in the cached default branch");
  printPaths(listed?.files ?? [], log);
  log('       writes ci = "local" to docs/stack.md');
}

function printCheckoutPaths(root, run, log) {
  const checkout = listWorkflows(root, "HEAD", run, true);
  if (checkout.error) return log(`Couldn't list the current checkout's workflow files from the objects this clone has (nothing was fetched or removed): ${checkout.error}`);
  if (checkout.files.length) {
    log("Workflow files in the current checkout's HEAD:");
    printPaths(checkout.files, log);
  }
}

/** Preview a move off Actions, or make it only with the workflow-removal opt-in. */
export async function ciLocal(dir = ".", { dryRun = false, removeWorkflows = false, ask, yes = false, log = console.log, run = realRun } = {}) {
  const top = run("git", ["rev-parse", "--show-toplevel"], { cwd: resolve(dir) });
  if (!top.ok) return log(`Not a git repo: ${resolve(dir)} (${firstLine(top)}). Run ${CI_FIX} in the repo.`), 1;
  const root = resolve(top.out);
  const remote = run("git", ["remote", "get-url", "origin"], { cwd: root });
  const repo = remote.ok ? githubRepo(remote.out) : null;
  if (!repo) {
    log("This repo has no GitHub remote (origin), so there is no Actions setting to turn off.");
    if (!dryRun && removeWorkflows !== true) printCheckoutPaths(root, run, log);
    return 1;
  }
  const listed = defaultBranchFiles(root, run);
  plan(repo, listed, log, dryRun);
  if (dryRun) return listed?.error ? 1 : 0;
  if (removeWorkflows !== true) {
    if (!listed?.files) printCheckoutPaths(root, run, log);
    return log(`Existing workflows stay in place. Removal is optional and requires ${REMOVE_WORKFLOWS}.`), 1;
  }
  if (!yes && automationLevel(root) !== "full" && !(ask && (await confirm(ask, "Turn Actions off and open the pull request?")))) {
    return log("Nothing changed."), 0;
  }
  return pullRequest(root, repo, { run, log });
}

const SIGNALS = ["SIGINT", "SIGTERM"];
/** Thrown by a step a signal stopped before it ran, so no failure line is printed for it (#203). */
class Stopped extends Error {}

// Every git or gh step from here is synchronous, so a SIGINT or SIGTERM sent to Node alone reaches the listener only
// once the step ends. The listener records it, and each step first gives it one turn of the event loop, then stops
// instead of running (#200). A Ctrl-C to the whole group also stops the child that is running. Cleanup uses `run`.
function stoppable(run) {
  const stop = { signal: null };
  const record = (signal) => (stop.signal ??= signal);
  const step = async (cmd, args, opts) => {
    await new Promise((next) => setImmediate(next));
    if (stop.signal) throw new Stopped(stop.signal);
    return run(cmd, args, opts);
  };
  const listen = (on) => SIGNALS.forEach((signal) => process[on ? "on" : "off"](signal, record));
  return { stop, step, listen };
}

// The issue and the pull request, from a temp worktree of the default branch.
async function pullRequest(root, repo, { run, log }) {
  const { stop, step, listen } = stoppable(run);
  listen(true);
  try {
    const code = await fromWorktree(root, repo, { run, step, log }).catch((error) => {
      if (!(error instanceof Stopped)) throw error;
    });
    if (!stop.signal) return code;
    log(`Stopped by ${stop.signal} before its next step. Its temp worktree, if made, is removed.`);
    return 128 + constants.signals[stop.signal];
  } finally {
    listen(false);
  }
}

async function fromWorktree(root, repo, { run, step, log }) {
  const base = json(await step("gh", ["api", `repos/${repo}`], { cwd: root })).default_branch;
  if (!SAFE_REF.test(base ?? "")) return log(`Couldn't read ${repo}'s default branch, so no pull request was opened.`), 1;
  const fetched = await step("git", ["fetch", "origin", base], { cwd: root });
  if (!fetched.ok) return log(`git fetch origin ${base} failed: ${firstLine(fetched)}`), 1;
  // Pin the tree for both listing and checkout so an overlapping fetch can't change the removal plan.
  const commit = await step("git", ["rev-parse", "--verify", `refs/remotes/origin/${base}^{commit}`], { cwd: root });
  if (!commit.ok || !COMMIT.test(commit.out)) return log(`Couldn't resolve ${repo}'s fetched ${base}. Actions and workflows were kept.`), 1;
  const listed = await step("git", workflowTreeArgs(commit.out), { cwd: root, binary: true });
  if (!listed.ok) return log(`Couldn't list ${repo}'s ${base} workflow files: ${firstLine(listed)}. Actions and workflows were kept.`), 1;
  const files = treePaths(listed.out);
  log(`${repo}'s fetched ${base}${files.length ? " has these files to remove" : " has no workflow files"}.`);
  printPaths(files, log);
  const off = await step("gh", ["api", "--method", "PUT", `repos/${repo}/actions/permissions`, "-F", "enabled=false"], { cwd: root });
  if (!off.ok) {
    log(`Couldn't turn Actions off for ${repo}: ${firstLine(off)}. It needs admin rights on the repo (gh auth login as an admin).`);
    return log("No issue or pull request was opened, so nothing could start a workflow."), 1;
  }
  log(`✓ Actions is off for ${repo}`);
  const parent = mkdtempSync(join(tmpdir(), "onrails-ci-local-"));
  const tree = join(parent, "checkout");
  const made = { branch: null, pushed: false };
  try {
    const added = await step("git", ["worktree", "add", "--detach", tree, commit.out], { cwd: root });
    if (!added.ok) return log(`git worktree add failed: ${firstLine(added)}`), 1;
    return await commitAndOpen(tree, repo, base, { step, log, made });
  } finally {
    // A second Ctrl-C can stop the remove; the folder still goes below, and prune drops its record (#200).
    if (!run("git", ["worktree", "remove", "--force", tree], { cwd: root }).ok) run("git", ["worktree", "prune"], { cwd: root });
    rmSync(parent, { recursive: true, force: true });
    // Pushed, the branch is on GitHub; unpushed, the local branch is the only copy of the commit.
    const deleted = made.pushed && run("git", ["branch", "-D", made.branch], { cwd: root }).ok;
    if (made.branch && !deleted) log(`The local branch ${made.branch} is kept: git push -u origin ${made.branch} sends it.`);
  }
}

// Every part of what the commit deletes or writes, parents first. One committed as a symlink on the default branch
// would take the delete or the write outside the worktree (#200).
const TOUCHED = [".github", ".github/workflows", "docs", "docs/stack.md"];
/** The first of TOUCHED that is a symlink, or that lstat can't read for any reason but "not there"; null if none. */
function unsafePath(tree) {
  for (const path of TOUCHED) {
    try {
      const stat = lstatSync(join(tree, path));
      if (stat.isSymbolicLink()) return { path, why: "is a symlink" };
      // A folder where the file goes would end the run with EISDIR and a stack trace (#203).
      if (path === "docs/stack.md" && stat.isDirectory()) return { path, why: "is a folder" };
    } catch (error) {
      // Only ENOENT means not there. ENOTDIR (a parent committed as a file) or EACCES would fail the delete or write.
      if (error.code !== "ENOENT") return { path, why: `can't be read (${error.code ?? error.message})` };
    }
  }
  return null;
}

async function commitAndOpen(tree, repo, base, { step, log, made }) {
  const unsafe = unsafePath(tree);
  if (unsafe) {
    log(`Stopped: ${unsafe.path} ${unsafe.why} on ${repo}'s ${base}, so ci local won't delete or write there.`);
    return log(`Make it a real folder or file, then run ${REMOVE_COMMAND} again. Actions is off; nothing else was done.`), 1;
  }
  rmSync(join(tree, ".github", "workflows"), { recursive: true, force: true });
  const stack = join(tree, "docs", "stack.md");
  writeFile(stack, withCiLocal(existsSync(stack) ? readFileSync(stack, "utf8") : ""));
  const changed = await step("git", ["status", "--porcelain"], { cwd: tree });
  if (!changed.ok) return log(`git status failed: ${firstLine(changed)}. No issue was opened; Actions is off.`), 1;
  if (!changed.out) return log(`${repo}'s ${base} has no workflow files and says ci = "local" already: no pull request needed.`), 0;
  const opened = await step("gh", ["api", "--method", "POST", `repos/${repo}/issues`, "-f", "title=Move off GitHub Actions",
    "-f", `body=Remove .github/workflows/ and record ci = "local" in docs/stack.md. Actions is already off for this repo (${REMOVE_COMMAND}).`], { cwd: tree });
  const issue = json(opened).number;
  if (!Number.isInteger(issue)) return log(`Couldn't open the issue on ${repo} (${firstLine(opened)}), so no pull request was opened.`), 1;
  const branch = `fix/${issue}-no-actions`;
  for (const args of [["switch", "-c", branch], ["add", "-A"],
    ["commit", "-q", "-m", removeWorkflowsMessage(issue)], ["push", "-u", "origin", branch]]) {
    const r = await step("git", args, { cwd: tree });
    if (!r.ok) return log(`git ${args[0]} failed: ${firstLine(r)}. Issue #${issue} is open; Actions is off.`), 1;
    if (args[0] === "switch") made.branch = branch;
  }
  made.pushed = true;
  const body = `Closes #${issue}\n\nRemoves .github/workflows/ and writes ci = "local" to docs/stack.md: every check, preview and deploy runs `
    + `from the agent's session. Actions is already off for this repo. This changes .github/ and docs/stack.md, so the agent-file guard `
    + "reviews it before it merges.\n\nOpened by `" + REMOVE_COMMAND + "`.";
  const pr = json(await step("gh", ["api", "--method", "POST", `repos/${repo}/pulls`, "-f", "title=Move off GitHub Actions", "-f", `head=${branch}`,
    "-f", `base=${base}`, "-f", `body=${body}`], { cwd: tree }));
  if (!pr.html_url) return log(`Pushed ${branch}, but couldn't open the pull request. Open it from ${branch} to ${base}.`), 1;
  log(`✓ Pull request: ${pr.html_url} (${branch}, closes #${issue})`);
  return 0;
}
