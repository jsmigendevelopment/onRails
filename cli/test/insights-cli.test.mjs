// `npx onrails insights` (#339, part of #281): the summary of the records in docs/insights/, for one repo or, with
// --all, every onRails repo under a folder. Every record here is made up, and every folder is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { dayFolder, fileName, validate } from "../src/insights-record.mjs";

const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));
const SHA = "a".repeat(40);

/** A valid record with the envelope filled in, the way the writer fills it. */
function rec(kind, at, fields) {
  const record = { v: 1, kind, at, issue: null, pr: null, sha: null, job: null, tool: null, model: "unknown", effort: "unknown", ...fields };
  assert.deepEqual(validate(record), [], JSON.stringify(record));
  return record;
}
const review = (at, pr, verdict, more = {}) => rec("review", at, { pr, sha: SHA, model: "opus", effort: "high", round: 1, verdict, must: 0, nice: 0, ...more });
const job = (at, pr, more = {}) => rec("job", at, { job: "build", issue: 7, pr, outcome: "finished", ...more });
const merge = (at, pr) => rec("merge", at, { pr, conflicted: [] });

/** A repo folder (a .git folder marks it) holding the records, as the writer names them. */
function repo(parent, name, records = null, extra = {}) {
  const dir = join(parent, name);
  mkdirSync(join(dir, ".git"), { recursive: true });
  (records ?? []).forEach((record, i) => {
    mkdirSync(join(dir, dayFolder(record)), { recursive: true });
    writeFileSync(join(dir, dayFolder(record), fileName(record, i.toString(16).padStart(6, "0"))), `${JSON.stringify(record, null, 2)}\n`);
  });
  for (const [path, text] of Object.entries(extra)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const run = (cwd, ...args) => spawnSync(process.execPath, [CLI, "insights", ...args], { cwd, encoding: "utf8", env: safeEnv() });

/** Every file under dir with its bytes and time, to show a run changed nothing. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = join(d, e.name);
    if (e.isDirectory()) return walk(p);
    out[p] = `${readFileSync(p, "utf8")}@${statSync(p).mtimeMs}`;
  });
  walk(dir);
  return out;
}

const ONE = [review("2026-11-26T10:00:00.000Z", 40, "pass")];

test("AC-339-1: WHEN a folder holds two repos with records and one without THEN --all prints a summary naming the two and not the third", () => {
  const folder = tmp("onrails-insights-");
  repo(folder, "alpha", ONE);
  repo(folder, "beta", [merge("2026-11-26T12:00:00.000Z", 3)]);
  repo(folder, "gamma");
  const r = run(folder, "--all", folder);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 repos, 2 records\./);
  assert.ok(r.stdout.includes("| alpha | 1 | 0 |"), r.stdout);
  assert.ok(r.stdout.includes("| beta | 1 | 0 |"), r.stdout);
  assert.ok(!r.stdout.includes("gamma"), r.stdout);
});

test("AC-339-1: WHEN repos sit three folders down THEN --all finds them, and not one four down, a link or a repo's own subfolder", () => {
  const folder = tmp("onrails-insights-");
  repo(join(folder, "a", "b"), "deep", ONE);
  repo(join(folder, "a", "b", "c"), "toodeep", ONE);
  repo(join(folder, "node_modules"), "pkg", ONE);
  const outer = repo(folder, "outer", ONE);
  repo(join(outer, "vendor"), "inner", ONE);
  repo(folder, "marked", null, { ".onrails.json": "{}\n" });
  const r = run(folder, "--all", folder);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /3 repos, 2 records\./);
  for (const name of ["deep", "outer", "marked"]) assert.ok(r.stdout.includes(`| ${name} |`), r.stdout);
  for (const name of ["toodeep", "pkg", "inner"]) assert.ok(!r.stdout.includes(name), r.stdout);
});

test("AC-339-2: WHEN 3 review records for opus and high hold one with verdict changes THEN rejections show 1 of 3 for that model and effort", () => {
  const folder = tmp("onrails-insights-");
  const dir = repo(folder, "alpha", [
    review("2026-11-26T10:00:00.000Z", 40, "changes", { job: "review-code" }),
    review("2026-11-26T11:00:00.000Z", 41, "pass", { job: "review-code" }),
    review("2026-11-26T12:00:00.000Z", 42, "pass", { job: "review-code" }),
  ]);
  const r = run(dir, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes("| pr-review | opus | high | 1 of 3 |"), r.stdout);
});

test("AC-339-2: WHEN a review record names no job THEN its review job record at the same pull request and sha gives the skill, and a model it lacks", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", [
    review("2026-11-26T10:00:00.000Z", 40, "changes", { model: "unknown", effort: "unknown" }),
    rec("job", "2026-11-26T10:01:00.000Z", { job: "review-security", pr: 40, sha: SHA, model: "sonnet", effort: "low", outcome: "fail" }),
    review("2026-11-26T11:00:00.000Z", 41, "pass"),
  ]);
  const r = run(dir, dir);
  assert.ok(r.stdout.includes("| pr-security | sonnet | low | 1 of 1 |"), r.stdout);
  assert.ok(r.stdout.includes("| unknown | opus | high | 0 of 1 |"), r.stdout);
});

test("AC-339-3: WHEN a pull request has fix-round records 1 and 2 then a merge THEN fix rounds to merge shows 2 for it", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", [
    job("2026-11-26T09:00:00.000Z", null, { outcome: "started" }),
    job("2026-11-26T09:30:00.000Z", 40, { outcome: "pr-opened" }),
    rec("fix-round", "2026-11-26T10:00:00.000Z", { pr: 40, round: 1, fixed: 2 }),
    rec("fix-round", "2026-11-26T11:00:00.000Z", { pr: 40, round: 2, fixed: 1 }),
    merge("2026-11-26T12:30:00.000Z", 40),
  ]);
  const r = run(dir, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes("Fix rounds to merge: 2 over 1 merged pull request."), r.stdout);
  // Time runs from the issue's start record, before the pull request existed, to the merge.
  assert.ok(r.stdout.includes("| alpha #40 | 3 h 30 min | 2 | 0 | 0 |"), r.stdout);
});

test("AC-339-4: WHEN a check record has flaky_rerun true THEN it counts as one wasted run and one flaky test", () => {
  const pass = { commands: [{ name: "lint", result: "pass", seconds: 4 }], failed_step: null, state: "success" };
  const dir = repo(tmp("onrails-insights-"), "alpha", [
    rec("check", "2026-11-26T10:00:00.000Z", { pr: 40, sha: SHA, ...pass, flaky_rerun: true }),
    rec("check", "2026-11-26T11:00:00.000Z", { pr: 40, sha: SHA, ...pass }),
  ]);
  const r = run(dir, dir);
  assert.ok(r.stdout.includes("Check runs: 2. Wasted: 1 (failed or run again). Flaky: 1 (passed on a rerun)."), r.stdout);
});

test("AC-339-4: WHEN a check failed with no rerun THEN it is a wasted run and not a flaky test", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", [
    rec("check", "2026-11-26T10:00:00.000Z", {
      pr: 40, sha: SHA, state: "failure", failed_step: "test", commands: [{ name: "test", result: "fail", seconds: 9 }],
    }),
  ]);
  assert.ok(run(dir, dir).stdout.includes("Check runs: 1. Wasted: 1 (failed or run again). Flaky: 0 (passed on a rerun)."));
});

test("AC-339-5: WHEN --json out.json runs THEN the file parses and holds every valid record and the numbers", () => {
  const folder = tmp("onrails-insights-");
  const records = [review("2026-11-26T10:00:00.000Z", 40, "changes"), merge("2026-11-26T12:00:00.000Z", 40)];
  repo(folder, "alpha", records, { "docs/insights/2026-11-26/0900-job-0-zzzzzz.json": "{ not json\n" });
  const out = join(tmp("onrails-insights-out-"), "out.json");
  const r = run(folder, "--all", folder, "--json", out);
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(readFileSync(out, "utf8"));
  assert.deepEqual(Object.keys(data), ["repos", "records", "numbers"]);
  assert.deepEqual(data.records, records);
  assert.deepEqual(data.repos.map(({ name, records: n, skipped }) => [name, n, skipped]), [["alpha", 2, 1]]);
  assert.equal(data.numbers.reviewRejections[0].rejections, 1);
  assert.equal(data.numbers.mergedPullRequests[0].pr, 40);
  assert.deepEqual(data.numbers.checkRuns, { runs: 0, wasted: 0, flaky: 0 });
});

test("AC-339-6: WHEN a record file is invalid JSON THEN the summary still prints and says 1 skipped", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", ONE, { "docs/insights/2026-11-26/0900-job-0-zzzzzz.json": "{ not json\n" });
  const r = run(dir, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 repo, 1 record\. 1 file skipped: not a valid record\./);
  assert.ok(r.stdout.includes("| alpha | 1 | 1 |"), r.stdout);
});

test("AC-339-7: WHEN PR 40 has two usage records waiting 10 and 20 minutes THEN its usage shows 2 and 30 minutes", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", [
    job("2026-11-26T09:00:00.000Z", 40),
    rec("usage", "2026-11-26T10:00:00.000Z", { pr: 40, limit: "seven_day", waited_minutes: 10 }),
    rec("usage", "2026-11-26T11:00:00.000Z", { pr: 40, limit: "five_hour", waited_minutes: 20 }),
    rec("usage", "2026-11-26T11:30:00.000Z", { pr: 41, limit: "five_hour", waited_minutes: 5 }),
    merge("2026-11-26T12:00:00.000Z", 40),
  ]);
  const r = run(dir, dir);
  assert.ok(r.stdout.includes("| alpha #40 | 3 h 00 min | 0 | 2 | 30 |"), r.stdout);
});

test("AC-339-7: WHEN two repos both have a PR 40 THEN each keeps its own records, and a PR with no job record has an unknown time", () => {
  const folder = tmp("onrails-insights-");
  repo(folder, "alpha", [job("2026-11-26T09:00:00.000Z", 40), merge("2026-11-26T10:00:00.000Z", 40)]);
  repo(folder, "beta", [rec("usage", "2026-11-26T09:00:00.000Z", { pr: 40, limit: "seven_day", waited_minutes: 7 }), merge("2026-11-26T10:00:00.000Z", 40)]);
  const r = run(folder, "--all", folder);
  assert.ok(r.stdout.includes("| alpha #40 | 1 h 00 min | 0 | 0 | 0 |"), r.stdout);
  assert.ok(r.stdout.includes("| beta #40 | unknown | 0 | 1 | 7 |"), r.stdout);
});

test("AC-339-1: WHEN insights runs THEN it writes no record and changes no file, and --since leaves out older days", () => {
  const folder = tmp("onrails-insights-");
  repo(folder, "alpha", [review("2026-11-20T10:00:00.000Z", 40, "changes"), review("2026-11-26T10:00:00.000Z", 41, "pass")]);
  const before = snapshot(folder);
  const all = run(folder, "--all", folder);
  const since = run(folder, "--all", folder, "--since", "2026-11-25");
  assert.deepEqual(snapshot(folder), before);
  assert.ok(all.stdout.includes("| unknown | opus | high | 1 of 2 |"), all.stdout);
  assert.ok(since.stdout.includes("| unknown | opus | high | 0 of 1 |"), since.stdout);
  assert.ok(since.stdout.includes("From 2026-11-25 (UTC)."), since.stdout);
});

test("AC-339-5: WHEN --json names a file inside docs/insights/ THEN it refuses with exit 2 and writes nothing", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", ONE);
  const before = snapshot(dir);
  const r = run(dir, "--json", join(dir, "docs/insights/2026-11-26/out.json"));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /never writes inside docs\/insights/);
  assert.deepEqual(snapshot(dir), before);
});

test("AC-339-1: WHEN the arguments are wrong THEN it says so and exits 2", () => {
  const folder = tmp("onrails-insights-");
  for (const args of [["--all"], ["--bogus"], ["--since", "2026-13-40"], ["--all", folder, folder], ["--all", join(folder, "nope")], ["--json"]]) {
    const r = run(folder, ...args);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}`);
    assert.match(r.stderr, /^insights: /);
  }
});

test("AC-339-2: WHEN a review was carried to a merge commit THEN it is not counted as a second review", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", [
    review("2026-11-26T10:00:00.000Z", 40, "changes", { job: "review-code" }),
    review("2026-11-26T11:00:00.000Z", 40, "changes", { job: "carry-review" }),
  ]);
  const r = run(dir, dir);
  assert.ok(r.stdout.includes("| pr-review | opus | high | 1 of 1 |"), r.stdout);
  assert.ok(!r.stdout.includes("carry-review"), r.stdout);
});

test("AC-339-1: WHEN no folder is named THEN it reads the repo it runs in, and says so when it is in none", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", ONE);
  execFileSync("git", ["-C", dir, "init", "-q"], { env: safeEnv() });
  mkdirSync(join(dir, "src"));
  const inRepo = run(join(dir, "src"));
  assert.equal(inRepo.status, 0, inRepo.stderr);
  assert.match(inRepo.stdout, /1 repo, 1 record\./);
  const nowhere = run(tmp("onrails-insights-"));
  assert.equal(nowhere.status, 2, nowhere.stdout);
  assert.match(nowhere.stderr, /in no repo; name a folder, or use --all/);
});

test("AC-339-1: WHEN the arguments are --week THEN the weekly report still runs", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", ONE);
  const r = run(dir, "--week", "2026-W48", dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^# Weekly report · 2026-W48\n/);
});
