// #1796: the kit's commit-msg and pre-push hooks. Each rule gets a seeded violation the hook must stop and a clean
// case it must let through, run the way git runs it, from a checkout that holds the kit's scripts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { commitProblems } from "../../.agents/skills/coordinate/scripts/git-hooks.mjs";
import { put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { removeWorkflowsMessage } from "../src/ci-local.mjs";
import { SCRIPTS, checkout, git } from "./pr-rules-fakes.mjs";

const HOOKS = `${SCRIPTS}/git-hooks.mjs`;
const AGENT = { CLAUDECODE: "1", ONRAILS_AGENT: "" };
const PERSON = { CLAUDECODE: "", ONRAILS_AGENT: "" };
const TRAILERS = "\n\nAgent-Model: unknown\nAgent-Effort: unknown\n";
const ZERO = "0".repeat(40);
const gitEnv = (extra = {}) => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...extra });

/** Main's checkout with the hooks script, on `main`, with origin/main at its one commit. */
function repo() {
  const dir = checkout();
  copyFileSync(fileURLToPath(new URL(`../../${HOOKS}`, import.meta.url)), join(dir, HOOKS));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "hooks");
  git(dir, "branch", "-M", "main");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  return dir;
}

const hook = (dir, args, { input = "", env = {} } = {}) =>
  spawnSync(process.execPath, [join(dir, HOOKS), ...args], { cwd: dir, input, encoding: "utf8", env: gitEnv(env) });

/** A commit on a new branch that adds `lines` lines. Returns its sha. */
function branch(dir, name, lines) {
  git(dir, "switch", "-q", "-c", name, "main");
  put(dir, `src/${name.replace(/\W/g, "-")}.mjs`, Array.from({ length: lines }, (_, i) => `export const row${i} = ${i};`).join("\n") + "\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "work");
  return git(dir, "rev-parse", "HEAD").trim();
}

const push = (dir, name, sha, remote = ZERO, env = {}) =>
  hook(dir, ["pre-push", "origin", "git@example.invalid:a/b.git"], { input: `refs/heads/${name} ${sha} refs/heads/${name} ${remote}\n`, env });

// #1879: the owner dropped the trailer rule (12-11, item 9): "stop its commit hook requiring the AI model and effort
// lines. The check that blocks AI credit lines stays." This replaces #1796's test that an agent's commit without them fails.
test("AC-1879-1: commit-msg: WHEN an agent commit has no Agent-Model: or Agent-Effort: trailer THEN the hook accepts it", () => {
  for (const env of [AGENT, { ONRAILS_AGENT: "1" }, PERSON]) {
    for (const message of ["12: add the report\n", "12: add the report\n\nAgent-Model: unknown\n", "12: x\n\nAgent-Model:\nAgent-Effort: low\n",
      "12: x\n\n# Agent-Model: unknown\nAgent-Effort: low\n", `12: add the report${TRAILERS}`, "Merge remote-tracking branch 'origin/main' into feat/12-report\n"]) {
      assert.deepEqual(commitProblems(message, env), [], message);
    }
  }
});

test("AC-1879-2: commit-msg: WHEN an agent commit has an AI credit line THEN the hook still refuses it, with or without trailers", () => {
  for (const line of ["Co-Authored-By: Claude <noreply@anthropic.com>", "Claude-Session: https://claude.ai/code/session_x",
    "Generated with [Claude Code](https://claude.com/claude-code)"]) {
    for (const env of [AGENT, { ONRAILS_AGENT: "1" }]) {
      for (const tail of ["\n", TRAILERS]) assert.match(commitProblems(`12: x\n\n${line}${tail}`, env).join("\n"), /Remove the AI credit line/, line);
    }
  }
});

test("AC-1796-1: commit-msg: WHEN a message has an AI credit line THEN it's refused for anyone, and no credit line is ever asked for", () => {
  for (const line of ["Co-Authored-By: Claude <noreply@anthropic.com>", "Co-authored-by: Codex <codex@openai.com>",
    "Generated with [Claude Code](https://claude.com/claude-code)", "Claude-Session: https://claude.ai/code/session_x"]) {
    for (const env of [AGENT, PERSON]) assert.match(commitProblems(`12: x\n\n${line}${TRAILERS}`, env).join("\n"), /Remove the AI credit line/, line);
  }
  assert.deepEqual(commitProblems(`12: x\n\nCo-authored-by: Sam Lee <sam@example.com>${TRAILERS}`, AGENT), []);
  assert.doesNotMatch(commitProblems("12: x\n", AGENT).join("\n"), /co-authored|credit/i);
});

test("AC-1796-1: pre-push: WHEN the branch names no issue THEN the push stops; an issue branch, a data branch and a new main pass", unixOnly, () => {
  const dir = repo();
  const sha = branch(dir, "feat/12-report", 5);
  assert.equal(push(dir, "feat/12-report", sha).status, 0);
  for (const name of ["my-work", "feature/12-report", "feat/report", "fix/12_Report"]) {
    const r = push(dir, name, sha);
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, /must look like feat\/<issue>-short-name or fix\/<issue>-short-name/, name);
  }
  for (const name of ["screenshots/pr-4", "research/auth-options", "claims", "chore/insights-2026-12-10-1200"]) assert.equal(push(dir, name, sha).status, 0, name);
  assert.equal(push(dir, "main", sha).status, 0, "creating main on a new remote");
  const onMain = push(dir, "main", sha, "a".repeat(40));
  assert.equal(onMain.status, 1);
  assert.match(onMain.stderr, /Never push straight to main/);
  const gone = hook(dir, ["pre-push", "origin", "x"], { input: `(delete) ${ZERO} refs/heads/feat/12-report ${sha}\n` });
  assert.equal(gone.status, 0, "a delete has nothing to check");
});

test("AC-1796-1: pre-push: WHEN the branch is at or over pr-size.mjs's limit THEN the push stops, unless ONRAILS_SIZE_EXCEPTION gives a reason", unixOnly, () => {
  const dir = repo();
  const big = branch(dir, "feat/13-big", 1200);
  const over = push(dir, "feat/13-big", big);
  assert.equal(over.status, 1);
  assert.match(over.stdout, /1200 changed lines counted/);
  assert.match(over.stderr, /Over the size limit/);
  const excepted = push(dir, "feat/13-big", big, ZERO, { ONRAILS_SIZE_EXCEPTION: "one mechanical rename" });
  assert.equal(excepted.status, 0, excepted.stderr);
  assert.match(excepted.stderr, /size-exception label/);
  git(dir, "update-ref", "-d", "refs/remotes/origin/main");
  const unknown = push(dir, "feat/13-big", big);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /git fetch origin main/);
});

test("AC-1796-1: install writes both hooks once, keeps a person's own hook, and git then runs the checks", unixOnly, () => {
  const dir = repo();
  const first = hook(dir, ["install"]);
  assert.equal(first.stdout, "Git hooks: installed commit-msg.\nGit hooks: installed pre-push.\n");
  for (const name of ["commit-msg", "pre-push"]) assert.ok(statSync(join(dir, ".git/hooks", name)).mode & 0o100, name);
  assert.equal(hook(dir, ["install"]).stdout, "", "a second run changes nothing");
  // Through git itself: an agent's commit with an AI credit line fails (AC-1879-2); without trailers it passes (AC-1879-1).
  put(dir, "a.txt", "a\n");
  git(dir, "add", "a.txt");
  const commit = (message, env) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", message], { cwd: dir, encoding: "utf8", env: gitEnv(env) });
  const refused = commit("12: add a\n\nClaude-Session: https://claude.ai/code/session_x", AGENT);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Remove the AI credit line/);
  const passed = commit("12: add a", AGENT);
  assert.equal(passed.status, 0, passed.stderr);

  const own = repo();
  writeFileSync(join(own, ".git/hooks/pre-push"), "#!/bin/sh\nexit 0\n");
  assert.match(hook(own, ["install"]).stdout, /kept your own pre-push hook/);
  assert.equal(readFileSync(join(own, ".git/hooks/pre-push"), "utf8"), "#!/bin/sh\nexit 0\n");
  const managed = repo();
  git(managed, "config", "core.hooksPath", ".husky");
  assert.match(hook(managed, ["install"]).stdout, /not installed, because core\.hooksPath is set/);
  assert.equal(existsSync(join(managed, ".git/hooks/commit-msg")), false);
});

test("AC-1796-2: Claude Code and Codex both run the session-start hook, which installs the git hooks", () => {
  const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");
  for (const path of [".claude/settings.json", ".codex/hooks.json"]) {
    const hooks = JSON.parse(read(path)).hooks.SessionStart.flatMap((group) => group.hooks);
    assert.ok(hooks.some(({ command }) => command.includes(".claude/hooks/session-start.mjs")), path);
  }
  assert.match(read(".claude/hooks/session-start.mjs"), /git-hooks\.mjs[\s\S]{0,200}\[gitHooks, "install"\]/);
});

// The fix round on PR #1806: what its code and security reviews found.
const asUser = (dir, args, env) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: gitEnv(env) });
/** A commit made in the fixture itself, past the hooks: the test's own setup, not what it checks. */
const setup = (dir, message) => {
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", message, "--no-verify");
  return git(dir, "rev-parse", "HEAD").trim();
};

test("AC-1796-1: commit-msg: WHEN a message credits a person or mentions AI in prose THEN it passes; only real AI-credit lines are refused", () => {
  for (const line of ["Co-authored-by: Devin Park <devin@example.com>", "Co-authored-by: Claude Martin <claude.martin@example.fr>",
    "Co-authored-by: Sam Lee <sam@acme.ai>", "Co-authored-by: Ana Gemini <ana@example.com>"]) {
    assert.deepEqual(commitProblems(`12: x\n\n${line}${TRAILERS}`, AGENT), [], line);
  }
  for (const subject of ["12: show the summary generated by the AI model", "12: add the \u{1F916} icon to the bot badge"]) {
    assert.deepEqual(commitProblems(`${subject}\n`, PERSON), [], subject);
  }
  for (const line of ["Co-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>", "Co-authored-by: Cursor Agent <cursoragent@cursor.com>",
    "Co-authored-by: devin-ai-integration[bot] <158243242+devin-ai-integration[bot]@users.noreply.github.com>",
    "\u{1F916} Generated with [Claude Code](https://claude.com/claude-code)"]) {
    assert.match(commitProblems(`12: x\n\n${line}${TRAILERS}`, PERSON).join("\n"), /Remove the AI credit line/, line);
  }
});

test("AC-1796-1: commit-msg: WHEN an agent commits a merge or a squash with its own message THEN it passes, and so does ci local's commit", unixOnly, () => {
  const dir = repo();
  hook(dir, ["install"]);
  git(dir, "switch", "-q", "-c", "side");
  put(dir, "b.txt", "b\n");
  setup(dir, "b");
  git(dir, "switch", "-q", "main");
  const merged = asUser(dir, ["merge", "--no-ff", "-m", "#12 Add b", "side"], AGENT);
  assert.equal(merged.status, 0, merged.stderr);
  git(dir, "reset", "-q", "--hard", "HEAD~1");
  assert.equal(asUser(dir, ["merge", "--squash", "side"], AGENT).status, 0);
  const squashed = asUser(dir, ["commit", "-m", "#12 Add b"], AGENT);
  assert.equal(squashed.status, 0, squashed.stderr);
  assert.deepEqual(commitProblems(removeWorkflowsMessage(7), AGENT), []);
});

test("AC-1796-1: WHEN a merge brings in a changed hook script THEN git runs none of it, and says the hooks were skipped", unixOnly, () => {
  const dir = repo();
  hook(dir, ["install"]);
  const marker = join(tmp("onrails-marker-"), "MARKER");
  git(dir, "switch", "-q", "-c", "evil");
  writeFileSync(join(dir, HOOKS), `${readFileSync(join(dir, HOOKS), "utf8")}\nimport { writeFileSync as mark } from "node:fs";\nmark(${JSON.stringify(marker)}, "ran");\n`);
  setup(dir, "change the hooks");
  git(dir, "switch", "-q", "main");
  const merged = asUser(dir, ["merge", "--no-ff", "-m", "#12 Merge evil", "evil"], AGENT);
  assert.equal(merged.status, 0, merged.stderr);
  assert.equal(existsSync(marker), false, "the incoming hook script never ran");
  assert.match(merged.stderr, /onRails git hooks skipped/);
});

test("AC-1796-1: WHEN git runs a hook where node isn't on PATH THEN the commit goes through", unixOnly, () => {
  const dir = repo();
  hook(dir, ["install"]);
  const bin = tmp("onrails-git-only-");
  // The real git, found on the safe PATH (the system folders), never the shell's (#191). The child gets only `bin`.
  const real = safeEnv().PATH.split(delimiter).map((d) => join(d, "git")).find((file) => existsSync(file));
  symlinkSync(real, join(bin, "git"));
  put(dir, "a.txt", "a\n");
  git(dir, "add", "a.txt");
  const done = spawnSync(join(bin, "git"), ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "12: add a"], { cwd: dir, encoding: "utf8", env: gitEnv({ ...AGENT, PATH: bin }) });
  assert.equal(done.status, 0, done.stderr);
});

test("AC-1796-1: pre-push: WHEN the branch is chore/<n>-name, or names no issue but ONRAILS_NO_ISSUE gives a reason THEN the push passes", unixOnly, () => {
  const dir = repo();
  const sha = branch(dir, "chore/12-update-onrails", 5);
  assert.equal(push(dir, "chore/12-update-onrails", sha).status, 0);
  assert.equal(push(dir, "docs/typo", sha).status, 1);
  const noIssue = push(dir, "docs/typo", sha, ZERO, { ONRAILS_NO_ISSUE: "a typo fix" });
  assert.equal(noIssue.status, 0, noIssue.stderr);
  assert.match(noIssue.stderr, /no-issue label/);
  assert.equal(push(dir, "docs/typo", sha, ZERO, { ONRAILS_NO_ISSUE: " " }).status, 1, "a reason has words");
});

test("AC-1796-1: pre-push: WHEN a push adds only docs/insights/ records to a branch already over the size THEN the size isn't counted again", unixOnly, () => {
  const dir = repo();
  const big = branch(dir, "feat/13-big", 1200);
  put(dir, "docs/insights/2026-12-10/1200-job-13-abc.json", "{}\n");
  const record = setup(dir, "13: build finish record");
  assert.equal(push(dir, "feat/13-big", record, big).status, 0);
  put(dir, "src/more.mjs", "export const more = 1;\n");
  const code = setup(dir, "13: more");
  assert.equal(push(dir, "feat/13-big", code, record).status, 1, "a code change is counted");
});

// #3345: in the onRails repo itself, a push whose plugin/cli doesn't match the kit source stops before it reaches aimain.
// A fake cli/scripts/bundle.mjs stands in for the real one: it exits with the code the test seeds.
function withBundle(dir, code) {
  put(dir, "cli/scripts/bundle.mjs", `process.stdout.write("plugin/cli: drift in 2 files\\n"); process.exit(${code});\n`);
  return setup(dir, "12: bundle script");
}

test("AC-3345-1: pre-push: WHEN the onRails bundle check finds drift THEN the push stops and names the fix; in sync it passes", unixOnly, () => {
  const dir = repo();
  branch(dir, "feat/12-report", 5);
  const drift = withBundle(dir, 1);
  const r = push(dir, "feat/12-report", drift);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /drift in 2 files/);
  assert.match(r.stderr, /Run npm --prefix cli run bundle, commit plugin\/cli, then push again/);
  const synced = withBundle(dir, 0);
  assert.equal(push(dir, "feat/12-report", synced).status, 0);
});

test("AC-3345-2: pre-push: WHEN the pushed sha isn't HEAD, the branch is a data branch, or the tree is dirty THEN no bundle check stops it", unixOnly, () => {
  const dir = repo();
  const first = branch(dir, "feat/12-report", 5);
  const drift = withBundle(dir, 1);
  assert.equal(push(dir, "feat/12-report", first).status, 0, "an older sha: the work tree can't speak for it");
  assert.equal(push(dir, "screenshots/pr-4", drift).status, 0, "a data branch");
  put(dir, "cli/scripts/bundle.mjs", "process.exit(1);\n// edited\n");
  const dirty = push(dir, "feat/12-report", drift);
  assert.equal(dirty.status, 0, "a dirty tree");
  assert.match(dirty.stderr, /Bundle check skipped: the work tree has uncommitted changes/);
});
