// #2145: only synthetic runs, in a private board folder for each test.
import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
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

function project() {
  const cwd = tmp(), home = tmp();
  const file = (suffix) => join(home, ".onrails", "boards", "app." + suffix);
  function run(now, ...args) {
    const env = safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now, TZ: "UTC" });
    return spawnSync(process.execPath, [BOARD, ...args, "--project", "app"], { cwd, env, encoding: "utf8" });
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
