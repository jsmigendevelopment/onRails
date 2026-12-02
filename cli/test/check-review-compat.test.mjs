import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { parseLine, toLine, validate } from "../src/insights-record.mjs";
import { JOB, ME, ME_ID, OLD, REVIEW, pathOf, record, records, run, setup } from "./insights-land-fakes.mjs";
import { block, check, NICE, passes, ROOT, SHA } from "./check-review-fixtures.mjs";

const ARCHIVE = "docs/insights/2026-11-27/2356-review-434-41aca4.json";
const NOW = "2026-11-28T00:00:00Z";

// The existing #441 comment shapes and record fixtures, copied from insights-harvest-check-line.test.mjs.
const PASS = record("check", {
  commands: [{ name: "node scripts/sync-skills.mjs --check", result: "pass", seconds: 1 }],
  failed_step: null, flaky_rerun: false, state: "success", fence: "bubblewrap",
});
const FAIL = record("check", {
  commands: [{ name: "cd cli && npm test", result: "fail", seconds: 9 }], failed_step: "cd cli && npm test", flaky_rerun: false, state: "failure",
});
const reviewerComment = ({ reviewed = SHA, verdict = `Checks: pass @ ${SHA}`, lines = [toLine(JOB), toLine(REVIEW), toLine(PASS)] } = {}) => [
  `Code review: approve @ ${reviewed}`, "Needs the person: no.", "", "Read from the diff, the issue and the check results only.", "",
  `Review: pass @ ${reviewed}`, verdict, `Weakening review: pass @ ${reviewed}`, "", ...lines,
].join("\n");
const APPROVED = reviewerComment();
const CHANGES = reviewerComment({ verdict: `Checks: fail @ ${SHA}`, lines: [toLine(FAIL)] }).replace("Code review: approve", "Code review: request changes");

function keptByHarvest(dir, ...drafts) {
  const comments = drafts.map((body, index) => ({ id: index + 7, user: { login: ME, id: ME_ID }, body }));
  const found = run(dir, ["harvest", "--pr", "40", "--repo", "acme/app"], { "repos/acme/app/issues/40/comments": comments });
  assert.equal(found.status, 0, found.stderr);
  assert.doesNotMatch(found.stderr, /skipped/);
  return Object.entries(records(dir)).filter(([path]) => path !== pathOf(OLD)).map(([, value]) => value);
}

function reader(script, args, dir, home) {
  const result = spawnSync(process.execPath, [join(ROOT, ".agents/skills", script), ...args], {
    cwd: dir, encoding: "utf8", timeout: 5000,
    env: safeEnv({ HOME: home, USERPROFILE: home, ONRAILS_NOW: NOW, CLAUDE_PROJECT_DIR: dir }),
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function assertReportReaders(dir, ...drafts) {
  const home = tmp("review-board-home-");
  for (const draft of drafts) {
    const verdict = draft.split("\n")[0].replace(/^Code review:/, "code review:");
    const board = (args) => reader("coordinate/scripts/board.mjs", args, dir, home);
    board(["event", "review", "pr=40", `verdict=${verdict}`]);
    const { rows } = JSON.parse(board(["rows"]));
    assert.equal(rows.length, 1);
    assert.match(rows[0].section, /In review/);
    assert.equal(rows[0].status, `in review: ${verdict}`);
  }

  const retro = reader("retro/scripts/retro-gather.mjs", [
    "--scope", "window-1d", "--since", "1d", "--now", NOW, "--dir", dir, "--json",
  ], dir, home);
  const { reviews, failedChecks } = JSON.parse(retro).insights;
  assert.deepEqual(reviews, { total: 2, pass: 1, changes: 1, items: [{ pr: 434, round: 1, must: 1, file: ARCHIVE }] });
  assert.equal(failedChecks.length, 1);
  assert.equal(failedChecks[0].step, "cd cli && npm test");
}

test("AC-1325-5: WHEN old review records without per-finding categories are read THEN harvest, insights, board and retro keep their results", unixOnly, () => {
  const { dir } = setup();
  const archived = readFileSync(join(ROOT, ARCHIVE), "utf8");
  const archive = JSON.parse(archived);
  const kept = keptByHarvest(dir, APPROVED, CHANGES);
  const key = (value) => `${value.kind}:${value.state ?? ""}`;
  assert.deepEqual(Object.fromEntries(kept.map((value) => [key(value), value])), {
    "job:": JOB, "review:": REVIEW, "check:success": PASS, "check:failure": FAIL,
  });
  assert.equal(kept.length, 4);
  assert.deepEqual(APPROVED.split("\n").map(parseLine).filter(Boolean), [JOB, REVIEW, PASS]);
  assert.deepEqual(CHANGES.split("\n").map(parseLine).filter(Boolean), [FAIL]);
  assert.deepEqual(validate(archive), []);
  assert.deepEqual(parseLine(toLine(archive)), archive);
  assert.deepEqual([archive.sha, archive.round, archive.verdict, archive.must, archive.nice, archive.categories],
    ["30053bce9ecd60d0df814e0faf930d17618c11fd", 1, "changes", 1, 2, ["bugs", "tests"]]);
  put(dir, ARCHIVE, archived);
  assertReportReaders(dir, APPROVED, CHANGES);
});

test("AC-1325-5: WHEN a findings block is added THEN readers keep the verdict, checks line and legacy footer", unixOnly, () => {
  const { dir } = setup();
  const findings = block([NICE, { ...NICE, number: 2, issue: 124 }]);
  const current = reviewerComment({ lines: [findings, "", toLine(JOB), toLine(REVIEW), toLine(PASS)] });
  if (process.env.ONRAILS_1325_BASE_PROBE !== "1") passes(check(current));
  const kept = keptByHarvest(dir, current, CHANGES);
  assert.equal(kept.length, 4);
  assert.deepEqual(current.split("\n").map(parseLine).filter(Boolean), [JOB, REVIEW, PASS]);
  put(dir, ARCHIVE, readFileSync(join(ROOT, ARCHIVE), "utf8"));
  assertReportReaders(dir, current, CHANGES);
});
