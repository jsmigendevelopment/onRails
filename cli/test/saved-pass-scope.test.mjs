// Tests for a check record's scope (#2262): mark-check.mjs --scope build marks a build-and-typecheck pass, and
// saved-pass.mjs counts only a full one, so a build-only pass on a pull request's head never stands in for main's full
// checks. Each test builds a small checkout in a temp folder with a copy of the coordinate scripts and starts the copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { dayFolder, fileName, validate } from "../src/insights-record.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPTS = ".agents/skills/coordinate/scripts";
const SHA = "c".repeat(40);
const NO_SHELL_GIT = Object.fromEntries(Object.keys(safeEnv()).filter((name) => /^GIT_/i.test(name)).map((name) => [name, undefined]));
const GIT_ENV = {
  ...NO_SHELL_GIT, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "loop", GIT_AUTHOR_EMAIL: "loop@example.invalid", GIT_COMMITTER_NAME: "loop", GIT_COMMITTER_EMAIL: "loop@example.invalid",
};
const BUILD_ONLY = /covered build and typecheck only/;

function git(cwd, args, { input, env = {} } = {}) {
  const r = spawnSync("git", args, { cwd, input, encoding: "utf8", env: safeEnv({ ...GIT_ENV, ...env }) });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A new commit on `parent` with `files` (path to text) added through a throwaway index. */
function commitOn(dir, parent, files) {
  const env = { GIT_INDEX_FILE: join(tmp("onrails-index-"), "index") };
  git(dir, ["read-tree", parent], { env });
  const entries = Object.entries(files).map(([path, text]) => `100644 ${git(dir, ["hash-object", "-w", "--stdin"], { input: text })}\t${path}`);
  git(dir, ["update-index", "-z", "--index-info"], { input: entries.map((e) => `${e}\0`).join(""), env });
  return git(dir, ["commit-tree", git(dir, ["write-tree"], { env }), "-p", parent, "-m", "change"]);
}

/** A temp checkout of main with the coordinate scripts and a docs folder, and a commit `passed` on top that adds app code. */
function checkout() {
  const dir = tmp("onrails-scope-");
  git(dir, ["init", "-q", "-b", "main"]);
  cpSync(join(REPO, SCRIPTS), join(dir, SCRIPTS), { recursive: true });
  copyGitHubTrust(dir);
  writeFileSync(join(dir, "README.md"), "app\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "init"]);
  mkdirSync(join(dir, "docs"));
  const passed = commitOn(dir, git(dir, ["rev-parse", "HEAD"]), { "app.js": "ok\n" });
  return { dir, passed };
}

const json = (record) => `${JSON.stringify(record, null, 2)}\n`;
/** A gate's `check` record for sha, as mark-check.mjs writes it: a scope only when `fields` gives one. */
const check = (sha, fields = {}) => ({
  v: 1, kind: "check", at: "2026-12-15T10:00:00.000Z", issue: null, pr: 40, sha, job: null, tool: null, model: "unknown", effort: "unknown",
  state: "success", commands: [{ name: "npm run build", result: "pass", seconds: 12 }], failed_step: null, flaky_rerun: false, ...fields,
});
const job = (sha) => ({ v: 1, kind: "job", at: "2026-12-15T11:00:00.000Z", issue: 7, pr: 40, sha, job: "build", tool: "claude-code", model: "unknown", effort: "unknown", outcome: "pass" });
let ids = 0;
/** The path the writer would give record, relative to the checkout. */
const pathFor = (record) => `${dayFolder(record)}/${fileName(record, (ids++).toString(16).padStart(6, "0"))}`;
/** Writes record into dir's record folder, uncommitted, as mark-check.mjs leaves it in main's checkout. */
function save(dir, record) {
  const path = join(dir, pathFor(record));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, json(record));
}

/** saved-pass.mjs from dir's copy, with a fake gh. */
function savedPass(dir, sha) {
  const gh = fakeGh(tmp("onrails-gh-"), {}, NO_SHELL_GIT);
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "saved-pass.mjs"), sha], { cwd: dir, encoding: "utf8", env: gh.env });
  return { ...r, out: `${r.stdout}${r.stderr}` };
}

/** The gate's file: a build-and-typecheck pass. */
const GATE = { pr: 40, commands: [{ command: "npm run build", result: "pass", seconds: 12 }, { command: "npm run typecheck", result: "pass", seconds: 8 }], failed: null, rerun: false };

/** mark-check.mjs --record in a fresh checkout against a fake gh that accepts the post, with `extra` arguments. */
function mark(extra) {
  const { dir } = checkout();
  const gate = join(tmp("onrails-gate-"), "record.json");
  writeFileSync(gate, JSON.stringify(GATE));
  const fake = fakeGh(tmp("onrails-gh-"), { [`repos/acme/app/statuses/${SHA}`]: {} }, { ONRAILS_NOW: "2026-12-15T14:32:00Z" });
  const args = [SHA, "--repo", "acme/app", "--state", "success", "--record", gate, ...extra];
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "mark-check.mjs"), ...args], { cwd: dir, encoding: "utf8", env: fake.env });
  const wrote = /^Insights: wrote (.+)$/m.exec(r.stdout)?.[1];
  const posts = fake.calls().split("\n").filter((l) => l.startsWith("api -X POST")).length;
  return { ...r, posts, record: wrote && existsSync(wrote) ? JSON.parse(readFileSync(wrote, "utf8")) : null };
}

test("AC-2262-1: WHEN mark-check.mjs <sha> ... --record <file> --scope build runs THEN the check record it writes has scope: build", unixOnly, () => {
  const r = mark(["--scope", "build"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.record?.scope, "build", r.stdout);
  assert.deepEqual(validate(r.record), [], "a valid record");
  assert.equal(r.posts, 1);
});

// The default keeps today's record, with no scope field, so AC-331-1's exact record (AC-2262-8) and threat list item 5
// hold; saved-pass reads it as full (threat list item 3). `--scope full` writes the field.
test("AC-2262-2: WHEN mark-check runs with --record and no --scope THEN the record reads as scope full: today's record, or scope: full with --scope full", unixOnly, () => {
  const r = mark([]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.record && !Object.hasOwn(r.record, "scope"), `today's record, no scope field: ${r.stdout}`);
  assert.deepEqual(validate(r.record), [], "a valid record");
  const full = mark(["--scope", "full"]);
  assert.equal(full.record?.scope, "full", full.stdout);
  assert.deepEqual(validate(full.record), [], "a valid record");
  for (const record of [r.record, full.record]) {
    const { dir, passed } = checkout();
    save(dir, { ...record, sha: passed });
    const saved = savedPass(dir, passed);
    assert.equal(saved.status, 0, `scope ${record.scope ?? "absent"} reads as full: ${saved.out}`);
  }
});

test("AC-2262-3: WHEN the newest passing record for a tree has scope build THEN saved-pass exits 1 and says the pass covered build and typecheck only", unixOnly, () => {
  const { dir, passed } = checkout();
  const same = commitOn(dir, passed, {});
  save(dir, check(passed, { scope: "build" }));
  const r = savedPass(dir, same);
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, BUILD_ONLY);
  assert.doesNotMatch(r.stdout, /Checks: pass/);
  save(dir, check(passed, { at: "2026-12-15T09:00:00.000Z", scope: "full" }));
  assert.equal(savedPass(dir, same).status, 1, "an older full pass doesn't outrank the newest build-only one");
  save(dir, check(same, { at: "2026-12-15T10:00:00.000Z", scope: "full" }));
  const tie = savedPass(dir, same);
  assert.equal(tie.status, 1, `a full and a build-only pass at the same moment: no saved pass: ${tie.out}`);
  assert.match(tie.stdout, BUILD_ONLY);
});

test("AC-2262-4: WHEN a head differs from commit C only by records and C's passing record has scope build THEN saved-pass exits 1, not 3", unixOnly, () => {
  const { dir, passed } = checkout();
  const head = commitOn(dir, passed, { [pathFor(job(passed))]: json(job(passed)) });
  save(dir, check(passed, { scope: "build" }));
  const r = savedPass(dir, head);
  assert.equal(r.status, 1, r.out);
  assert.doesNotMatch(r.stdout, /Records only/);
  assert.match(r.stdout, BUILD_ONLY);
  assert.match(r.stdout, new RegExp(passed));
});

test("AC-2262-5: WHEN a passing record has scope full, or no scope field THEN saved-pass exits 0 or 3 as main does", unixOnly, () => {
  for (const fields of [{ scope: "full" }, {}]) {
    const why = fields.scope ?? "no scope";
    const { dir, passed } = checkout();
    const same = commitOn(dir, passed, {});
    const head = commitOn(dir, passed, { [pathFor(job(passed))]: json(job(passed)) });
    assert.deepEqual(validate(check(passed, fields)), [], `${why}: a valid record`);
    save(dir, check(passed, fields));
    const exact = savedPass(dir, same);
    assert.equal(exact.status, 0, `${why}: ${exact.out}`);
    assert.equal(exact.stdout, `Checks: pass @ ${same} (same tree as ${passed}, saved pass)\n`, why);
    const records = savedPass(dir, head);
    assert.equal(records.status, 3, `${why}: ${records.out}`);
    assert.match(records.stdout, new RegExp(`^Records only since ${passed}:`), why);
  }
});

test("AC-2262-5: WHEN a full pass for C and a newer build-only pass for C' both differ from the head only by records THEN the full pass gives exit 3", unixOnly, () => {
  const { dir, passed } = checkout();
  const later = commitOn(dir, passed, { [pathFor(job(passed))]: json(job(passed)) });
  const head = commitOn(dir, later, { [pathFor(job(later))]: json(job(later)) });
  save(dir, check(passed, { at: "2026-12-15T09:00:00.000Z", scope: "full" }));
  save(dir, check(later, { at: "2026-12-15T10:00:00.000Z", scope: "build" }));
  const r = savedPass(dir, head);
  assert.equal(r.status, 3, r.out);
  assert.match(r.stdout, new RegExp(`^Records only since ${passed}:`));
});

test("AC-2262-6: WHEN --scope has any value other than full or build, or is given twice THEN mark-check exits 2 and writes and posts nothing", unixOnly, () => {
  const cases = [["--scope", "Full"], ["--scope", ""], ["--scope", "build", "--scope", "full"], ["--scope", "full", "--scope", "full"],
    ["--scope"], ["--scope", "--description"], ["--scope=build"], ["--scope", "partial"]];
  for (const extra of cases) {
    const r = mark(extra);
    assert.equal(r.status, 2, `${JSON.stringify(extra)}: ${r.stdout}${r.stderr}`);
    assert.equal(r.record, null, `${JSON.stringify(extra)}: no record`);
    assert.doesNotMatch(r.stdout, /Insights: wrote/, JSON.stringify(extra));
    assert.equal(r.posts, 0, `${JSON.stringify(extra)}: no post`);
    assert.match(r.stderr, /--scope full\|build/, JSON.stringify(extra));
  }
});

test("AC-2262-7: WHEN a passing record holds any other scope value THEN it is no valid record and saved-pass refuses it and exits 1", unixOnly, () => {
  for (const scope of ["partial", "Full", "BUILD", "", null, true, ["full"]]) {
    const errors = validate(check(SHA, { scope }));
    assert.ok(errors.some((e) => e.startsWith("scope: ") && !/not a field/.test(e)), `${JSON.stringify(scope)}: ${errors}`);
    const { dir, passed } = checkout();
    save(dir, check(passed, { scope }));
    const r = savedPass(dir, commitOn(dir, passed, {}));
    assert.equal(r.status, 1, `${JSON.stringify(scope)}: ${r.out}`);
    assert.doesNotMatch(r.stdout, /Checks: pass/, JSON.stringify(scope));
  }
});
