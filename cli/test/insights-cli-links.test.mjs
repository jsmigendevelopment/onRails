// `npx onrails insights` and links, wrong picks and unreadable folders (#339, part of #281): a linked folder never
// reads or hides a record, a review job is matched to its own review, and every failure is one clean `insights:` line.
// Every record here is made up, and every folder is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { dayFolder, fileName, validate } from "../src/insights-record.mjs";

const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));
const SHA = "b".repeat(40);

/** A valid record with the envelope filled in, the way the writer fills it. */
function rec(kind, at, fields) {
  const record = { v: 1, kind, at, issue: null, pr: null, sha: null, job: null, tool: null, model: "unknown", effort: "unknown", ...fields };
  assert.deepEqual(validate(record), [], JSON.stringify(record));
  return record;
}
const review = (at, verdict) => rec("review", at, { pr: 40, sha: SHA, round: 1, verdict, must: 0, nice: 0 });
const reviewJob = (at, job, model, effort) => rec("job", at, { job, pr: 40, sha: SHA, model, effort, outcome: "pass" });

/** Writes the records into folder/docs/insights, as the writer names them. Returns the file paths. */
function put(folder, records) {
  return records.map((record, i) => {
    const dir = join(folder, dayFolder(record));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, fileName(record, i.toString(16).padStart(6, "0")));
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
    return path;
  });
}

/** A repo folder (a .git folder marks it), with records in its docs/insights. */
function repo(parent, name, records = []) {
  const dir = join(parent, name);
  mkdirSync(join(dir, ".git"), { recursive: true });
  put(dir, records);
  return dir;
}

const run = (cwd, ...args) => spawnSync(process.execPath, [CLI, "insights", ...args], { cwd, encoding: "utf8", env: safeEnv() });
const oneLine = (r) => {
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.equal(r.stdout, "", "no report is printed");
  assert.match(r.stderr, /^insights: [^\n]+\n$/, "one clean line, no stack trace");
};
/** Every file under dir, to show a run wrote nothing. */
const files = (dir) => readdirSync(dir, { recursive: true }).sort();

test("AC-339-2: WHEN one sha has a review-code and a review-security job THEN each review goes to the job it followed, not the last job", () => {
  const dir = repo(tmp("onrails-insights-"), "alpha", [
    reviewJob("2026-11-26T10:00:00.000Z", "review-code", "opus", "high"),
    review("2026-11-26T10:20:00.000Z", "changes"),
    review("2026-11-26T10:40:00.000Z", "changes"),
    review("2026-11-26T10:50:00.000Z", "pass"),
    reviewJob("2026-11-26T11:00:00.000Z", "review-security", "sonnet", "low"),
    review("2026-11-26T11:20:00.000Z", "pass"),
  ]);
  const r = run(dir, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes("| pr-review | opus | high | 2 of 3 |"), r.stdout);
  assert.ok(r.stdout.includes("| pr-security | sonnet | low | 0 of 1 |"), r.stdout);
});

test("AC-339-1: WHEN a repo's docs folder is a link to a folder outside the repo THEN no record outside is read or counted", () => {
  const folder = tmp("onrails-insights-");
  const outside = join(folder, "outside");
  put(outside, [review("2026-11-26T10:00:00.000Z", "changes")]);
  const dir = repo(folder, "alpha");
  symlinkSync(join(outside, "docs"), join(dir, "docs"));
  const r = run(dir, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 repo, 0 records\./);
  assert.ok(r.stdout.includes("| alpha | 0 | 0 |"), r.stdout);
  assert.ok(r.stdout.includes("No review records."), r.stdout);
});

test("AC-339-5: WHEN --json names a file in a linked folder, or a linked record file, THEN it refuses with exit 2 and writes nothing", () => {
  const folder = tmp("onrails-insights-");
  const dir = repo(folder, "alpha");
  const records = join(dir, "docs", "insights");
  const [record] = put(dir, [review("2026-11-26T10:00:00.000Z", "pass")]);
  const before = readFileSync(record, "utf8");
  symlinkSync(records, join(folder, "linked-folder"));
  symlinkSync(record, join(folder, "linked-file.json"));
  symlinkSync(join(records, "2026-11-26", "new.json"), join(folder, "dangling.json"));
  const names = files(dir);
  for (const out of [join(folder, "linked-folder", "out.json"), join(folder, "linked-folder", "new", "out.json"), join(folder, "linked-file.json"), join(folder, "dangling.json")]) {
    const r = run(folder, dir, "--json", out);
    assert.equal(r.status, 2, `${out}: ${r.stdout}`);
    assert.match(r.stderr, /^insights: --json never writes inside docs\/insights/);
  }
  assert.deepEqual(files(dir), names);
  assert.equal(readFileSync(record, "utf8"), before);
});

test("AC-339-5: WHEN --json names a folder THEN it says so in one line, exit 2, before any report", () => {
  const folder = tmp("onrails-insights-");
  const dir = repo(folder, "alpha", [review("2026-11-26T10:00:00.000Z", "pass")]);
  const r = run(folder, dir, "--json", folder);
  oneLine(r);
  assert.match(r.stderr, /--json .* is a folder/);
});

test("AC-339-1: WHEN --all finds a subfolder it can't read THEN it says which in one line, exit 2, before any report", { skip: process.getuid?.() === 0 && "root reads every folder" }, () => {
  const folder = tmp("onrails-insights-");
  repo(folder, "alpha", [review("2026-11-26T10:00:00.000Z", "pass")]);
  const locked = join(folder, "locked");
  mkdirSync(locked);
  chmodSync(locked, 0o000);
  try {
    const r = run(folder, "--all", folder);
    oneLine(r);
    assert.match(r.stderr, /can't read .*locked: EACCES/);
  } finally {
    chmodSync(locked, 0o755);
  }
});

test("AC-339-1: WHEN --all names a link THEN it says it is a link, not a folder", () => {
  const folder = tmp("onrails-insights-");
  const real = join(folder, "real");
  repo(real, "alpha", [review("2026-11-26T10:00:00.000Z", "pass")]);
  symlinkSync(real, join(folder, "linked"));
  const r = run(folder, "--all", join(folder, "linked"));
  oneLine(r);
  assert.match(r.stderr, /is a link, not a folder/);
  assert.ok(!existsSync(join(folder, "out.json")));
});
