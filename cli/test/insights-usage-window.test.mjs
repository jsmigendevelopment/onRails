// #431 and #572, follow-ups to #381: how the weekly report rows escalations when a retry or an unknown model is in
// the chain, and the zone rule for a job record's started and ended. #1098 retired the usage reading tests that lived
// here: the records no longer carry a usage reading.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, switchOffKit, tmp } from "./helpers.mjs";
import { dayFolder, fileName, validate } from "../src/insights-record.mjs";
import { recordProblem } from "../../.agents/skills/coordinate/scripts/insights-land.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const WRITER = join(switchOffKit(), ".agents/skills/coordinate/scripts/insights.mjs");
const REPORT = join(REPO, ".agents/skills/coordinate/scripts/insights-week.mjs");
const AT = "2026-11-24T11:00:00.000Z";
const NOW = "2026-12-01T09:00:00Z";

/** A record with the envelope filled in, the way the writer fills it. */
const raw = (kind, at, fields) => ({ v: 1, kind, at, issue: null, pr: null, sha: null, job: null, tool: null, model: "unknown", effort: "unknown", ...fields });
/** The same, and it must be valid. */
function rec(kind, at, fields) {
  const record = raw(kind, at, fields);
  assert.deepEqual(validate(record), [], JSON.stringify(record));
  return record;
}
const build = (at, issue, pr, more = {}) => rec("job", at, { job: "build", issue, pr, model: "opus", effort: "high", outcome: "finished", ...more });
const merge = (at, pr) => rec("merge", at, { pr, conflicted: [] });
const job = (more) => raw("job", AT, { job: "build", issue: 12, pr: 40, model: "opus", effort: "high", outcome: "finished", ...more });
const problems = (record, name) => validate(record).filter((e) => e.startsWith(`${name}:`));

/** A folder with docs/insights/<day>/ holding the records, as the writer names them. */
function project(records) {
  const dir = tmp("onrails-escalation-");
  records.forEach((record, i) => {
    mkdirSync(join(dir, dayFolder(record)), { recursive: true });
    writeFileSync(join(dir, dayFolder(record), fileName(record, i.toString(16).padStart(6, "0"))), `${JSON.stringify(record, null, 2)}\n`);
  });
  return dir;
}
const report = (dir) => {
  const r = spawnSync(process.execPath, [REPORT, "--week", "2026-W48"], { cwd: dir, encoding: "utf8", env: safeEnv({ ONRAILS_NOW: NOW }) });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

const RETRY = [
  build("2026-11-24T09:00:00.000Z", 30, 72, { model: "sonnet", effort: "medium" }),
  rec("job", "2026-11-24T10:00:00.000Z", { job: "review-code", pr: 72, model: "opus", effort: "medium", outcome: "fail", send_back: "review-must" }),
];

test("AC-431-3: WHEN a retry on the same model and effort follows an escalation THEN it stays inside that escalation's row", () => {
  const out = report(project([...RETRY,
    build("2026-11-24T11:00:00.000Z", 30, 72, { model: "opus", effort: "medium" }),
    rec("job", "2026-11-24T12:00:00.000Z", { job: "review-code", pr: 72, model: "opus", effort: "medium", outcome: "fail", send_back: "review-must" }),
    build("2026-11-24T13:00:00.000Z", 30, 72, { model: "opus", effort: "medium" }),
    rec("job", "2026-11-24T14:00:00.000Z", { job: "review-code", pr: 72, model: "opus", effort: "medium", outcome: "pass" }),
    merge("2026-11-24T15:00:00.000Z", 72)]));
  assert.ok(out.includes("Builds after a failed review or check: 2. Escalated: 1. Not escalated: 1. Unknown: 0."), out);
  assert.ok(out.includes("| #30 | sonnet · medium | opus · medium | yes |"), out);
  assert.equal(out.split("\n").filter((l) => l.startsWith("| #30 |")).length, 1, "one row");
});

test("AC-431-3: WHEN two builds of an issue share an unknown model or effort THEN the earlier row's fixed it is unknown, not yes", () => {
  const out = report(project([...RETRY,
    build("2026-11-24T11:00:00.000Z", 30, 72, { model: "unknown", effort: "unknown" }),
    rec("job", "2026-11-24T12:00:00.000Z", { job: "review-code", pr: 72, model: "opus", effort: "medium", outcome: "fail", send_back: "review-must" }),
    build("2026-11-24T13:00:00.000Z", 30, 72, { model: "unknown", effort: "unknown" }),
    rec("job", "2026-11-24T14:00:00.000Z", { job: "review-code", pr: 72, model: "opus", effort: "medium", outcome: "pass" }),
    merge("2026-11-24T15:00:00.000Z", 72)]));
  assert.ok(out.includes("| #30 | sonnet · medium | unknown · unknown | unknown |"), out);
  assert.ok(out.includes("| #30 | unknown · unknown | unknown · unknown | yes |"), out);
});

const escalation = (...runs) => report(project([...RETRY, ...runs, merge("2026-11-24T15:00:00.000Z", 72)]));
const failed = (at) => rec("job", at, { job: "review-code", pr: 72, model: "opus", effort: "medium", outcome: "fail", send_back: "review-must" });
const passed = (at) => rec("job", at, { job: "review-code", pr: 72, model: "opus", effort: "medium", outcome: "pass" });

test("AC-572-2: WHEN a known build is followed by a build with an unknown model THEN its fixed it is unknown, and the later one's is yes", () => {
  const out = escalation(
    build("2026-11-24T11:00:00.000Z", 30, 72, { model: "opus", effort: "medium" }), failed("2026-11-24T12:00:00.000Z"),
    build("2026-11-24T13:00:00.000Z", 30, 72, { model: "unknown", effort: "unknown" }), passed("2026-11-24T14:00:00.000Z"));
  assert.ok(out.includes("| #30 | sonnet · medium | opus · medium | unknown |"), out);
  assert.ok(out.includes("| #30 | opus · medium | unknown · unknown | yes |"), out);
});

test("AC-572-2: WHEN a build with an unknown model is followed by a known one THEN its fixed it is unknown, and the later one's is yes", () => {
  const out = escalation(
    build("2026-11-24T11:00:00.000Z", 30, 72, { model: "unknown", effort: "unknown" }), failed("2026-11-24T12:00:00.000Z"),
    build("2026-11-24T13:00:00.000Z", 30, 72, { model: "opus", effort: "medium" }), passed("2026-11-24T14:00:00.000Z"));
  assert.ok(out.includes("| #30 | sonnet · medium | unknown · unknown | unknown |"), out);
  assert.ok(out.includes("| #30 | unknown · unknown | opus · medium | yes |"), out);
});

test("AC-572-3: WHEN started or ended has no zone THEN validate names the field", () => {
  for (const name of ["started", "ended"]) {
    for (const value of ["2026-11-24T09:00:00", "2026-11-24T09:00:00.000", "2026-11-24T09:00", "2026-11-24 09:00:00", "2026-11-24", "Nov 24 2026 09:00"]) {
      assert.equal(problems(job({ [name]: value }), name).length, 1, `${name} ${JSON.stringify(value)}: ${validate(job({ [name]: value }))}`);
    }
    for (const value of ["2026-11-24T09:00:00Z", "2026-11-24T09:00:00.000Z", "2026-11-24T09:00Z", "2026-11-24T09:00:00+01:00"]) {
      assert.deepEqual(problems(job({ [name]: value }), name), [], `${name} ${value}`);
    }
  }
  // Text that is no time at all stays valid: the writer's `line` takes started=yesterday and the run line says unknown (AC-129-2).
  assert.deepEqual(validate(job({ started: "yesterday" })), []);
});

test("AC-572-3: WHEN the writer gets a started or ended with no zone THEN it exits 2 naming the field and writes nothing", () => {
  const dir = tmp("onrails-zone-writer-");
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir, encoding: "utf8", env: safeEnv() });
  const env = safeEnv({ ONRAILS_NOW: "2026-11-27T14:32:00Z" });
  delete env.CLAUDE_PROJECT_DIR;
  const base = ["job", "job=build", "issue=12", "outcome=finished", "model=opus", "effort=high", "tool=claude-code"];
  for (const bad of ["started=2026-11-27T14:20:00", "ended=2026-11-27 14:30:00"]) {
    const r = spawnSync(process.execPath, [WRITER, "write", ...base, bad], { cwd: dir, encoding: "utf8", env });
    assert.equal(r.status, 2, `${bad}: ${r.stderr}`);
    assert.ok(r.stderr.includes(bad.split("=")[0]), r.stderr);
  }
  assert.equal(existsSync(join(dir, "docs/insights")), false, "a refused write leaves no file");
  const ok = spawnSync(process.execPath, [WRITER, "write", ...base, "started=2026-11-27T14:20:00Z", "ended=2026-11-27T14:30:00Z"], { cwd: dir, encoding: "utf8", env });
  assert.equal(ok.status, 0, ok.stderr);
});

test("AC-572-3: WHEN every record under docs/insights/ on main is checked THEN all of them still pass", () => {
  const top = join(REPO, "docs/insights");
  const files = readdirSync(top).flatMap((day) => readdirSync(join(top, day)).map((file) => `docs/insights/${day}/${file}`));
  assert.ok(files.length > 0);
  for (const file of files) assert.equal(recordProblem(file, readFileSync(join(REPO, file))), null, file);
});
