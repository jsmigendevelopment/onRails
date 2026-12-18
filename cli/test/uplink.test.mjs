// #2145: only synthetic runs, in a private board folder for each test.
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { eventFor } from "../../.agents/skills/coordinate/scripts/uplink.mjs";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const BOARD = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/board.mjs", import.meta.url));
const DEPLOY = "2026-12-01T10:00:00.000Z";
const WEEK = "2026-12-08T10:00:00.000Z";
const LATER = "2026-12-08T10:00:00.001Z";
const SHA = "1234567890abcdef1234567890abcdef12345678";

function statusFor(board, apps, now = LATER) {
  const path = join(tmp(), "apps.json");
  writeFileSync(path, JSON.stringify(apps));
  return JSON.parse(board.ok(now, "status", "--apps", path));
}

function project(projectArgs = ["--project", "app"]) {
  const cwd = tmp(), home = tmp();
  const file = (suffix) => join(home, ".onrails", "boards", "app." + suffix);
  function run(now, ...args) {
    const env = safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now, TZ: "UTC" });
    return spawnSync(process.execPath, [BOARD, ...args, ...projectArgs], { cwd, env, encoding: "utf8" });
  }
  function ok(now, ...args) {
    const result = run(now, ...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  const events = () => readFileSync(file("uplink.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return { run, ok, events, file };
}

test("AC-2332-1: status shows independent alive, advancing and usable signals per app", () => {
  const board = project();
  board.ok(DEPLOY, "uplink", "deploy", "export-csv", SHA);
  board.ok(WEEK, "uplink", "acceptance", "export-csv", SHA, "verified", "--deployed");
  const apps = [
    { app: "running", loopRunning: true, merges: [], milestoneSteps: [], releaseTargets: [] },
    { app: "advancing", loopRunning: false, merges: [],
      milestoneSteps: [{ id: "build-export", completedAt: WEEK }], releaseTargets: [] },
    { app: "app", loopRunning: false, merges: [], milestoneSteps: [],
      releaseTargets: [{ outcomeId: "export-csv", sha: SHA }] },
  ];
  const signals = statusFor(board, apps).map(({ app, alive, advancing, usable }) => ({ app, alive, advancing, usable }));
  assert.deepEqual(signals, [
    { app: "running", alive: true, advancing: false, usable: false },
    { app: "advancing", alive: false, advancing: true, usable: false },
    { app: "app", alive: false, advancing: false, usable: true },
  ]);
});

test("AC-2332-2: only acceptance on the current deployed version completes a milestone", () => {
  const board = project();
  const outcomeId = "export-csv";
  const apps = [{ app: "app", loopRunning: false, merges: [], milestoneSteps: [],
    releaseTargets: [{ outcomeId, sha: SHA }] }];
  const state = (now) => statusFor(board, apps, now)[0];
  board.ok(DEPLOY, "uplink", "acceptance", outcomeId, SHA, "local-before");
  board.ok(WEEK, "uplink", "deploy", outcomeId, SHA);
  board.ok(WEEK, "uplink", "acceptance", outcomeId, SHA, "local-after");
  assert.equal(state().usable, false);
  assert.equal(state().releaseTargets[0].complete, false);
  assert.equal(board.run(LATER, "uplink", "acceptance", outcomeId, SHA, "local-after", "--deployed").status, 2);
  const wrong = "f".repeat(40);
  assert.equal(board.run(LATER, "uplink", "acceptance", outcomeId, wrong, "wrong", "--deployed").status, 2);
  board.ok(LATER, "uplink", "acceptance", outcomeId, SHA, "deployed-run", "--deployed");
  assert.equal(state().usable, true);
  assert.equal(state().releaseTargets[0].complete, true);
  board.ok("2026-12-09T10:00:00Z", "uplink", "deploy", outcomeId, wrong);
  board.ok("2026-12-10T10:00:00Z", "uplink", "deploy", outcomeId, SHA);
  const afterRollback = "2026-12-10T10:00:01Z";
  assert.equal(board.run(afterRollback, "uplink", "acceptance", outcomeId, SHA, "deployed-run", "--deployed").status, 2);
  // An acceptance prepared before the rollback can arrive late with the same SHA.
  appendFileSync(board.file("uplink.jsonl"), JSON.stringify({
    type: "acceptance", outcomeId, sha: SHA, runId: "late-run", ts: afterRollback, deployedAt: WEEK,
  }) + "\n");
  assert.equal(state(afterRollback).usable, false, "rollback needs a fresh verification");
});

test("status cannot confirm usability when an interrupted feed line might hide a deployment", () => {
  const board = project();
  const outcomeId = "export-csv";
  board.ok(DEPLOY, "uplink", "deploy", outcomeId, SHA);
  board.ok(WEEK, "uplink", "acceptance", outcomeId, SHA, "verified", "--deployed");
  appendFileSync(board.file("uplink.jsonl"), '{"type":"deploy"');
  const [row] = statusFor(board, [{ app: "app", loopRunning: true, merges: [],
    milestoneSteps: [], releaseTargets: [{ outcomeId, sha: SHA }] }]);
  assert.equal(row.alive, true);
  assert.equal(row.usable, false);
  assert.equal(row.releaseTargets[0].deployment, "unknown");
});

function recentMerges(maintenance) {
  return Array.from({ length: 10 }, (_, i) => ({
    number: i + 1,
    mergedAt: new Date(Date.parse(DEPLOY) + i * 60_000).toISOString(),
    maintenance: i >= 10 - maintenance,
  }));
}

test("AC-2332-3: status flags drift at seven maintenance merges in the latest ten without progress", () => {
  const merges = [
    { number: 11, mergedAt: "2026-11-30T10:00:00Z", maintenance: false },
    ...recentMerges(7),
  ];
  const [row] = statusFor(project(), [{ app: "app", loopRunning: true, merges,
    milestoneSteps: [{ id: "older-step", completedAt: "2026-11-30T09:00:00Z" }], releaseTargets: [] }]);
  assert.equal(row.drift, true);
  assert.equal(row.advancing, false);
});

test("AC-2332-4: six maintenance merges, recent progress, or a short history do not flag drift", () => {
  const defaults = { loopRunning: false, milestoneSteps: [], releaseTargets: [] };
  const results = statusFor(project(), [
    { ...defaults, app: "six", merges: recentMerges(6) },
    { ...defaults, app: "progress", merges: recentMerges(9),
      milestoneSteps: [{ id: "reviewed-export", completedAt: WEEK }] },
    { ...defaults, app: "short", merges: recentMerges(9).slice(1) },
  ]);
  assert.deepEqual(results.map(({ drift }) => drift), [false, false, false]);
});

test("AC-2332-5: status distinguishes missing and outdated deployments for release targets", () => {
  const board = project();
  const older = "e".repeat(40);
  board.ok(DEPLOY, "uplink", "deploy", "export-csv", SHA);
  board.ok(DEPLOY, "uplink", "acceptance", "export-csv", SHA, "first", "--deployed");
  board.ok(WEEK, "uplink", "deploy", "export-csv", older);
  board.ok(WEEK, "uplink", "deploy", "search", SHA);
  const defaults = { loopRunning: false, merges: [], milestoneSteps: [] };
  const rows = statusFor(board, [
    { ...defaults, app: "app", releaseTargets: [{ outcomeId: "export-csv", sha: SHA }, { outcomeId: "search", sha: SHA }] },
    { ...defaults, app: "never-deployed", releaseTargets: [{ outcomeId: "search", sha: SHA }] },
  ]);
  const deployments = rows.flatMap((row) => row.releaseTargets)
    .map(({ deployment, deployedSha, complete }) => ({ deployment, deployedSha, complete }));
  assert.deepEqual(deployments, [
    { deployment: "outdated", deployedSha: older, complete: false },
    { deployment: "current", deployedSha: SHA, complete: false },
    { deployment: "missing", deployedSha: null, complete: false },
  ]);
});

test("AC-2145-1: a recorded deploy publishes the outcome ID and the exact deployed SHA to Uplink", () => {
  const { run, ok, events } = project();
  const line = ok(DEPLOY, "uplink", "deploy", "export-csv", SHA);
  assert.match(line, /export-csv/);
  const event = { type: "deploy", outcomeId: "export-csv", sha: SHA, ts: DEPLOY };
  assert.deepEqual(JSON.parse(line), event);
  assert.deepEqual(events(), [event]);
  assert.equal(run(DEPLOY, "uplink", "deploy", "export-csv", SHA.slice(0, 7)).status, 2);
  assert.deepEqual(events(), [event]);
});

test("AC-2145-2: a sweep posts one blocker with the next check only after seven days without repeat use", () => {
  const { ok, file } = project();
  const sweep = (now) => readFileSync(ok(now, "render"), "utf8");
  const record = (type, outcomeId, runId, ts = WEEK, sha = SHA) => {
    appendFileSync(file("uplink.jsonl"), JSON.stringify({ type, outcomeId, sha, ts, runId }) + "\n");
  };
  ok(DEPLOY, "uplink", "deploy", "export-csv", SHA);
  assert.doesNotMatch(sweep(WEEK), /export-csv/);
  assert.match(sweep(LATER), /Needs you now[^#]*export-csv.*Next check.*export-csv/i);
  record("deploy", "export-csv"); // a replay must not restart the clock
  record("use", "export-csv", "before", "2026-11-30T10:00:00.000Z");
  record("use", "export-csv", "wrong-revision", WEEK, "e".repeat(40));
  record("acceptance", "export-csv", "qa");
  record("use", "export-csv", "qa");
  record("use", "export-csv", "first");
  record("use", "export-csv", "first");
  record("deploy", "search", undefined, DEPLOY);
  record("use", "search", "second");
  record("use", "search", "third");
  const rows = JSON.parse(ok(LATER, "rows")).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "blocker");
  assert.match(rows[0].item, /export-csv/);
  assert.equal(sweep(LATER).split("\n").filter((line) => line.includes("export-csv")).length, 1);
  record("use", "export-csv", "second");
  assert.doesNotMatch(sweep(LATER), /export-csv/);
  ok(LATER, "uplink", "deploy", "export-csv", "f".repeat(40));
  assert.doesNotMatch(sweep(LATER), /export-csv/);
  assert.match(sweep("2026-12-17T10:00:00Z"), /export-csv/);
});

test("AC-2145-2: a deployment cannot stand in for local board activity", () => {
  const { ok } = project();
  const board = (now) => ok(now, "render", "--print");
  ok(DEPLOY, "uplink", "deploy", "export-csv", SHA);
  assert.match(board(DEPLOY), /The board is not fed/);
  const overdue = board(LATER);
  assert.match(overdue, /The board is not fed/);
  assert.equal(overdue.match(/No repeat use for export-csv.*Next check/g)?.length, 1);

  ok(LATER, "event", "started", "issue=12", "title=Local work");
  const active = board(LATER);
  assert.doesNotMatch(active, /The board is not fed/);
  assert.match(active, /Local work/);
  assert.match(active, /No repeat use for export-csv/);
});

test("AC-2145-2: the documented sweep reads the deployed project even in a differently named checkout", () => {
  const { ok } = project([]); // Only the commands in board.md may select the project.
  const cache = tmp();
  for (const list of ["issues", "prs"]) writeFileSync(join(cache, `app-${list}.json`), "[]");
  const guide = readFileSync(new URL("../../.agents/skills/coordinate/board.md", import.meta.url), "utf8");
  function documented(command) {
    const prefix = "node .agents/skills/coordinate/scripts/board.mjs ";
    const line = guide.split("\n").find((line) => line.startsWith(prefix + command + " "));
    assert.ok(line, `missing ${command} example`);
    return line.slice(prefix.length).split(" ").map((arg) => arg.replace("<project>", "app")
      .replace("<cache>", cache).replace("<outcome-id>", "export-csv").replace("<deployed-sha>", SHA));
  }
  ok(DEPLOY, ...documented("uplink deploy"));
  ok(WEEK, "event", "needs-you", "level=blocker", "title=Local blocker");
  ok(WEEK, "event", "started", "issue=12", "title=Local work");
  const board = readFileSync(ok(LATER, ...documented("render")), "utf8");
  const { rows: allRows } = JSON.parse(ok(LATER, ...documented("rows")));
  assert.match(board, /Local blocker/);
  assert.match(board, /Local work/);
  assert.equal(allRows.length, 3);
  assert.ok(allRows.some((row) => row.status === "blocker" && row.item === "Local blocker"));
  assert.ok(allRows.some((row) => row.status === "building" && row.item === "Local work"));
  const rows = allRows.filter((row) => row.item.includes("export-csv"));
  assert.equal(board.split("\n").filter((line) => /export-csv.*Next check/.test(line)).length, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].project, "app");
  assert.equal(rows[0].status, "blocker");
  assert.match(rows[0].item, /export-csv/);
  assert.match(rows[0].note, /Next check.*export-csv/);
});

const fileModes = {
  skip: process.platform === "win32" || process.getuid?.() === 0 ? "requires a non-root POSIX reader" : false,
};
for (const view of ["render", "rows"]) {
  test(`AC-2145-2: ${view} warns and keeps local work when Uplink is unreadable`, fileModes, () => {
    const { run, ok, file } = project();
    ok(WEEK, "event", "needs-you", "level=blocker", "title=Local blocker");
    ok(WEEK, "event", "started", "issue=12", "title=Local work");
    const feed = file("uplink.jsonl");
    writeFileSync(feed, "", { mode: 0o000 });
    const result = view === "rows" ? run(LATER, "rows") : run(LATER, "render", "--print");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Local blocker/);
    assert.match(result.stdout, /Local work/);
    assert.match(result.stderr, /Uplink.*unavailable.*EACCES/i);
    if (view === "rows") {
      const { rows } = JSON.parse(result.stdout);
      assert.equal(rows.length, 2);
      assert.ok(rows.some((row) => row.status === "blocker" && row.item === "Local blocker"));
      assert.ok(rows.some((row) => row.status === "building" && row.item === "Local work"));
    }
  });
}

test("AC-2145-1: publication fails when the Uplink feed is writable but unreadable", fileModes, () => {
  const { run, ok, file } = project();
  ok(DEPLOY, "uplink", "deploy", "export-csv", SHA);
  const feed = file("uplink.jsonl");
  const before = readFileSync(feed, "utf8");
  chmodSync(feed, 0o200);
  const publish = run(WEEK, "uplink", "deploy", "search", SHA);
  chmodSync(feed, 0o600);
  assert.equal(publish.status, 2);
  assert.equal(publish.stdout, "");
  assert.equal(readFileSync(feed, "utf8"), before);
});

test("AC-2145-3: an interrupted append cannot hide an acceptance run or allow unverified use", () => {
  const { ok, file } = project();
  const emit = (type, run) => ok(WEEK, "uplink", type, "export-csv", SHA, run);
  const feed = file("uplink.jsonl");
  emit("acceptance", "qa-1");
  appendFileSync(feed, '{"type":');
  const accepted = emit("acceptance", "qa-2");
  const before = readFileSync(feed, "utf8");
  assert.equal(emit("use", "qa-2"), "");
  assert.equal(emit("use", "visit-1"), "", "the interrupted record could be this run's acceptance");
  assert.equal(readFileSync(feed, "utf8"), before);
  assert.equal(JSON.parse(accepted).runId, "qa-2");
  assert.equal(before.split("\n").at(-2), accepted);
});

test("AC-2145-3: an acceptance record missing its ID prevents use even if its JSON parses", () => {
  const { ok, file, events } = project();
  ok(WEEK, "uplink", "acceptance", "export-csv", SHA, "qa-1");
  const incomplete = { type: "acceptance", outcomeId: "export-csv", sha: SHA, ts: WEEK };
  appendFileSync(file("uplink.jsonl"), JSON.stringify(incomplete) + "\n");
  assert.equal(ok(WEEK, "uplink", "use", "export-csv", SHA, "qa-2"), "");
  assert.deepEqual(events().map((e) => e.type), ["acceptance", "acceptance"]);
});

test("AC-2145-3: the acceptance run's own ID never emits a use event", () => {
  const acceptance = { type: "acceptance", outcomeId: "export-csv", sha: SHA, runId: "qa-1", ts: DEPLOY };
  const use = (run) => eventFor([acceptance], ["use", "export-csv", SHA, run], new Date(WEEK));
  assert.equal(use("qa-1"), null);
  assert.equal(use("visit-1").type, "use");
  assert.equal(eventFor([acceptance], ["use", "search", SHA, "visit-1"], new Date(WEEK)), null);
  const { ok, events } = project();
  const emit = (type, run) => ok(WEEK, "uplink", type, "export-csv", SHA, run);
  ok(DEPLOY, "uplink", "deploy", "export-csv", SHA);
  assert.equal(emit("use", "qa-1"), "", "without a recorded acceptance, the run cannot be verified");
  assert.equal(JSON.parse(emit("acceptance", "qa-1")).runId, "qa-1");
  emit("acceptance", "qa-2");
  assert.equal(emit("use", "qa-1"), "");
  assert.equal(emit("use", "qa-2"), "");
  assert.deepEqual(events().map((e) => e.type), ["deploy", "acceptance", "acceptance"]);
  assert.equal(JSON.parse(emit("use", "visit-1")).runId, "visit-1");
  assert.match(ok(LATER, "render", "--print"), /No repeat use for export-csv/);
  emit("use", "visit-2");
  assert.doesNotMatch(ok(LATER, "render", "--print"), /export-csv/);
  assert.deepEqual(events().filter((e) => e.type === "use").map((e) => e.runId), ["visit-1", "visit-2"]);
});
