// #3141: a `check` record's success must be proved by its commands: at least one passed and none failed. The writer
// (insights.mjs), the publisher (mark-check.mjs --record) and the saved-pass lookup share insights-record.mjs's
// unprovedSuccess. Each test starts a copy of the coordinate scripts in a temp git repo, against a fake gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { dayFolder, fileName, unprovedSuccess, validate, writeProblems } from "../src/insights-record.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPTS = ".agents/skills/coordinate/scripts";
const SHA = "d".repeat(40);
const NO_SHELL_GIT = Object.fromEntries(Object.keys(safeEnv()).filter((name) => /^GIT_/i.test(name)).map((name) => [name, undefined]));
const GIT_ENV = {
  ...NO_SHELL_GIT, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "loop", GIT_AUTHOR_EMAIL: "loop@example.invalid", GIT_COMMITTER_NAME: "loop", GIT_COMMITTER_EMAIL: "loop@example.invalid",
};

/** The issue's synthetic run: build and typecheck, both skipped in zero seconds. */
const SKIPPED = [{ name: "build", result: "skipped", seconds: 0 }, { name: "typecheck", result: "skipped", seconds: 0 }];
const VALID = [{ name: "build", result: "pass", seconds: 12 }, { name: "test:e2e", result: "skipped", seconds: 0 }];
const RED = [{ name: "build", result: "pass", seconds: 12 }, { name: "typecheck", result: "fail", seconds: 4 }];
/** The gate file's form of a command list: command, not name. */
const gateCommands = (commands) => commands.map(({ name, ...rest }) => ({ command: name, ...rest }));

function git(cwd, args, { input, env = {} } = {}) {
  const r = spawnSync("git", args, { cwd, input, encoding: "utf8", env: safeEnv({ ...GIT_ENV, ...env }) });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A temp checkout of main with the coordinate scripts, a docs folder and one commit. */
function checkout() {
  const dir = tmp("onrails-proof-");
  git(dir, ["init", "-q", "-b", "main"]);
  cpSync(join(REPO, SCRIPTS), join(dir, SCRIPTS), { recursive: true });
  copyGitHubTrust(dir);
  writeFileSync(join(dir, "app.js"), "ok\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "init"]);
  mkdirSync(join(dir, "docs"));
  return { dir, head: git(dir, ["rev-parse", "HEAD"]) };
}

/** Every record file under dir's docs/insights/. */
const recordFiles = (dir) => {
  const root = join(dir, "docs/insights");
  return existsSync(root) ? readdirSync(root).flatMap((day) => readdirSync(join(root, day))) : [];
};

/** insights.mjs <mode> check in a fresh checkout, with the commands and state given. */
function writer(mode, state, commands) {
  const { dir } = checkout();
  const args = [join(dir, SCRIPTS, "insights.mjs"), mode, "check", "pr=40", `sha=${SHA}`, `state=${state}`, "model=unknown", "effort=unknown",
    `commands=${JSON.stringify(commands)}`];
  const r = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env: fakeGh(tmp("onrails-gh-"), {}, NO_SHELL_GIT).env });
  return { ...r, dir };
}

/** mark-check.mjs --record in a fresh checkout against a fake gh that accepts the post. */
function mark(state, commands, failed = null) {
  const { dir } = checkout();
  const gate = join(tmp("onrails-gate-"), "record.json");
  writeFileSync(gate, JSON.stringify({ pr: 40, commands: gateCommands(commands), failed, rerun: false }));
  const fake = fakeGh(tmp("onrails-gh-"), { [`repos/acme/app/statuses/${SHA}`]: {} }, { ONRAILS_NOW: "2026-12-20T07:00:00Z" });
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "mark-check.mjs"), SHA, "--repo", "acme/app", "--state", state, "--record", gate],
    { cwd: dir, encoding: "utf8", env: fake.env });
  return { ...r, dir, posts: fake.calls().split("\n").filter((l) => l.startsWith("api -X POST")).length };
}

/** A check record for sha, as mark-check.mjs writes it. */
const check = (sha, fields = {}) => ({
  v: 1, kind: "check", at: "2026-12-20T07:00:00.000Z", issue: null, pr: 40, sha, job: null, tool: null, model: "unknown", effort: "unknown",
  state: "success", commands: VALID, failed_step: null, flaky_rerun: false, ...fields,
});
let ids = 0;
/** Writes record into dir's record folder, uncommitted, as mark-check.mjs leaves it. */
function save(dir, record) {
  const path = join(dir, dayFolder(record), fileName(record, (ids++).toString(16).padStart(6, "0")));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
}
function savedPass(dir, sha) {
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "saved-pass.mjs"), sha], { cwd: dir, encoding: "utf8", env: fakeGh(tmp("onrails-gh-"), {}, NO_SHELL_GIT).env });
  return { ...r, out: `${r.stdout}${r.stderr}` };
}

test("AC-3141-1: WHEN success is requested for an empty or all-skipped command list THEN the writer exits nonzero with a diagnostic and emits no success record", unixOnly, () => {
  for (const [why, commands] of [["all skipped", SKIPPED], ["empty", []]]) {
    for (const mode of ["line", "write"]) {
      const r = writer(mode, "success", commands);
      assert.notEqual(r.status, 0, `${why}, ${mode}: ${r.stdout}`);
      assert.match(r.stderr, /state: success, but no command ran and passed/, `${why}, ${mode}`);
      assert.doesNotMatch(r.stdout, /onrails-insights/, `${why}, ${mode}: no line`);
      assert.deepEqual(recordFiles(r.dir), [], `${why}, ${mode}: no file`);
    }
  }
  const m = mark("success", SKIPPED);
  assert.equal(m.status, 2, m.stderr);
  assert.match(m.stderr, /--record .*--state success, but no command ran and passed/);
  assert.deepEqual(recordFiles(m.dir), [], "mark-check writes no record");
  assert.equal(m.posts, 0, "and posts no status");
});

test("AC-3141-2: WHEN a failed command accompanies a requested success THEN the publisher fails before posting any success status", unixOnly, () => {
  const r = mark("success", RED);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /--state success, but a command failed/);
  assert.equal(r.posts, 0, "no status posted");
  assert.deepEqual(recordFiles(r.dir), [], "no record");
  const w = writer("line", "success", RED);
  assert.equal(w.status, 2, w.stdout);
  assert.match(w.stderr, /state: success, but a command failed/);
});

test("AC-3141-3: WHEN the newest same-tree record reports success but all commands were skipped THEN saved-pass requires a fresh run", unixOnly, () => {
  const { dir, head } = checkout();
  save(dir, check(head, { at: "2026-12-20T06:00:00.000Z" }));
  save(dir, check(head, { commands: SKIPPED }));
  const r = savedPass(dir, head);
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /says success, but no command ran and passed.*Run the checks\./);
  assert.doesNotMatch(r.stdout, /Checks: pass/);
  // A red command beside a success, or no commands, is refused the same way, and also through the records-only path.
  for (const commands of [RED, []]) {
    const other = checkout();
    save(other.dir, check(other.head, { commands }));
    assert.equal(savedPass(other.dir, other.head).status, 1, JSON.stringify(commands));
  }
  const later = checkout();
  const env = { GIT_INDEX_FILE: join(tmp("onrails-index-"), "index") };
  const rec = check(later.head, { commands: SKIPPED });
  const path = `${dayFolder(rec)}/${fileName(rec, "abcdef")}`;
  git(later.dir, ["read-tree", later.head], { env });
  git(later.dir, ["update-index", "--add", "--cacheinfo", `100644,${git(later.dir, ["hash-object", "-w", "--stdin"], { input: "{}\n" })},${path}`], { env });
  const next = git(later.dir, ["commit-tree", git(later.dir, ["write-tree"], { env }), "-p", later.head, "-m", "records"]);
  save(later.dir, rec);
  const records = savedPass(later.dir, next);
  assert.equal(records.status, 1, records.out);
  assert.doesNotMatch(records.stdout, /Records only/);
});

test("AC-3141-4: WHEN a valid full run has a passing command and a legitimate optional skip THEN it remains accepted", unixOnly, () => {
  assert.equal(unprovedSuccess(check(SHA)), null);
  assert.deepEqual([...validate(check(SHA)), ...writeProblems(check(SHA))], []);
  const w = writer("line", "success", VALID);
  assert.equal(w.status, 0, w.stderr);
  assert.match(w.stdout, /onrails-insights .*"state":"success"/);
  const m = mark("success", VALID);
  assert.equal(m.status, 0, m.stderr);
  assert.equal(m.posts, 1);
  assert.equal(recordFiles(m.dir).length, 1);
  const { dir, head } = checkout();
  save(dir, check(head));
  const r = savedPass(dir, head);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.stdout, `Checks: pass @ ${head} (saved pass)\n`);
});

test("AC-3141-5: WHEN a preflight refusal leaves both commands skipped and the state is failure THEN the failure can still be recorded", unixOnly, () => {
  const w = writer("write", "failure", SKIPPED);
  assert.equal(w.status, 0, w.stderr);
  assert.equal(recordFiles(w.dir).length, 1, "the writer wrote it");
  const m = mark("failure", SKIPPED, "build");
  assert.equal(m.status, 0, m.stderr);
  assert.equal(recordFiles(m.dir).length, 1, "mark-check wrote it");
  assert.equal(m.posts, 1, "and posted the failure");
});

test("AC-3141-6: WHEN a command result is unknown or misspelled THEN the writer rejects the record before publishing a status", unixOnly, () => {
  for (const result of ["passed", "Pass", "unknown", "", undefined]) {
    const commands = [{ name: "build", result, seconds: 3 }];
    const w = writer("line", "success", commands);
    assert.equal(w.status, 2, `${result}: ${w.stdout}`);
    assert.match(w.stderr, /commands: each item needs name, result \(pass, fail or skipped\)/, String(result));
    const m = mark("success", commands);
    assert.equal(m.status, 2, `${result}: ${m.stderr}`);
    assert.match(m.stderr, /--record .*commands/, String(result));
    assert.equal(m.posts, 0, `${result}: no status`);
    assert.deepEqual(recordFiles(m.dir), [], `${result}: no record`);
  }
});
