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
